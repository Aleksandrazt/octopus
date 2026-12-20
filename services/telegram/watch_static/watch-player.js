/*
 * Плеер страницы просмотра с глубоким буфером.
 *
 * Встроенный плеер телефона держит впереди всего несколько секунд видео, поэтому любая
 * заминка Wi-Fi ставит фильм на паузу. Здесь файл качается сам: кусками по CHUNK_BYTES
 * в PARALLEL_FETCHES потока, пока впереди не наберётся до MAX_AHEAD_SECONDS. MP4Box режет
 * обычный MP4 на фрагменты, а MediaSource (на iPhone — ManagedMediaSource) их играет.
 * Если браузер так не умеет или файл не подходит, включается обычный плеер.
 */
"use strict";

(() => {
  const CHUNK_BYTES = 4 * 1024 * 1024;
  const PARALLEL_FETCHES = 2;
  const MAX_AHEAD_SECONDS = 240;
  const MIN_AHEAD_SECONDS = 20;
  // Браузер держит в SourceBuffer видео около 150 МБ и сверх того сам выбрасывает
  // загруженное. Запас впереди считается от этого объёма и битрейта фильма
  const BUFFER_BUDGET_BYTES = 96 * 1024 * 1024;
  // После QuotaExceededError цель уменьшается, чтобы не упираться в предел снова
  const QUOTA_BACKOFF = 0.75;
  const BEHIND_SECONDS = 10;
  const SEGMENT_SECONDS = 4;
  // Фрагменты, нарезанные, но ещё не принятые SourceBuffer: больше не качаем
  const MAX_QUEUED_SEGMENTS = 32;
  // Без moov в первых кусках файл не подготовлен к потоку: играем его как есть
  const MAX_CHUNKS_BEFORE_READY = 4;
  const MAX_RETRY_DELAY_MS = 8000;
  const STATUS_INTERVAL_MS = 1000;
  const BITS_IN_MBIT = 1e6;
  const RECONNECTING = "связь прервалась, докачиваю…";

  const video = document.getElementById("player");
  const status = document.getElementById("buffer-status");
  if (!video) {
    return;
  }
  const fileUrl = video.dataset.src;
  const Source = window.ManagedMediaSource || window.MediaSource;

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const isAbort = (error) => error && error.name === "AbortError";
  const show = (text) => {
    if (status) {
      status.textContent = text;
    }
  };

  /** Обычный плеер браузера с того же места, где остановился поток */
  function playNatively(reason, position = 0) {
    if (reason) {
      console.warn("Поток с буфером недоступен:", reason);
    }
    video.removeAttribute("src");
    video.src = fileUrl;
    if (position > 0) {
      video.addEventListener(
        "loadedmetadata",
        () => (video.currentTime = position),
        {
          once: true,
        },
      );
    }
    show("Обычный плеер браузера");
  }

  if (!Source || !window.MP4Box || !fileUrl) {
    playNatively("браузер не поддерживает MediaSource");
    return;
  }

  /** Размер файла из Content-Range: bytes 0-99/12345 */
  function totalSize(response) {
    const range = response.headers.get("content-range") || "";
    const total = Number(range.split("/")[1]);
    return Number.isFinite(total) && total > 0 ? total : null;
  }

  class BufferedStream {
    constructor() {
      this.size = null;
      this.fetchOffset = 0;
      this.pending = [];
      this.generation = 0;
      this.controller = new AbortController();
      this.tracks = [];
      this.ready = false;
      this.aheadTarget = MAX_AHEAD_SECONDS;
      this.chunksBeforeReady = 0;
      this.finished = false;
      this.stopped = false;
      this.pumping = false;
      this.streamingAllowed = true;
      this.networkBps = 0;
      // Идёт повтор после обрыва: строка статуса говорит об этом, пока кусок не скачается
      this.retrying = false;
      this.mp4 = MP4Box.createFile();
      this.mp4.onReady = (info) => this.onReady(info);
      this.mp4.onSegment = (id, track, buffer, sampleNum) =>
        this.onSegment(track, buffer, sampleNum);
      this.mp4.onError = (error) => this.fail(error);
    }

    start() {
      this.source = new Source();
      if (
        window.ManagedMediaSource &&
        this.source instanceof window.ManagedMediaSource
      ) {
        // ManagedMediaSource требует отказаться от AirPlay или дать ему отдельный источник
        video.disableRemotePlayback = true;
        this.source.addEventListener("startstreaming", () => {
          this.streamingAllowed = true;
          this.pump();
        });
        this.source.addEventListener("endstreaming", () => {
          this.streamingAllowed = false;
        });
      }
      this.source.addEventListener("sourceopen", () => this.pump(), {
        once: true,
      });
      video.src = URL.createObjectURL(this.source);
      for (const event of ["timeupdate", "progress", "playing"]) {
        video.addEventListener(event, () => {
          // Начало отрезка, который сейчас играет и докачивается: по нему перемотка
          // понимает, остался ли плеер в том же отрезке
          if (!video.seeking) {
            this.playingRange = this.rangeAt(video.currentTime);
          }
          this.pump();
        });
      }
      video.addEventListener("seeking", () => this.onSeeking());
      this.statusTimer = setInterval(
        () => this.showStatus(),
        STATUS_INTERVAL_MS,
      );
    }

    /** Сколько секунд загружено впереди текущего места */
    ahead() {
      const range = this.rangeAt(video.currentTime);
      return range ? range.end - video.currentTime : 0;
    }

    /** Загруженный отрезок, в который попадает время, или null */
    rangeAt(time) {
      const ranges = video.buffered;
      for (let index = 0; index < ranges.length; index += 1) {
        if (ranges.start(index) <= time + 0.5 && time < ranges.end(index)) {
          return { start: ranges.start(index), end: ranges.end(index) };
        }
      }
      return null;
    }

    queued() {
      return this.tracks.reduce((sum, track) => sum + track.queue.length, 0);
    }

    needsData() {
      return (
        !this.ready ||
        (this.streamingAllowed &&
          this.ahead() < this.aheadTarget &&
          this.queued() < MAX_QUEUED_SEGMENTS)
      );
    }

    /** Качать куски по порядку, держа несколько запросов в полёте */
    async pump() {
      if (this.pumping || this.stopped) {
        return;
      }
      this.pumping = true;
      try {
        while (!this.stopped && this.needsData()) {
          if (
            this.size !== null &&
            this.fetchOffset >= this.size &&
            !this.pending.length
          ) {
            this.finish();
            break;
          }
          this.fillPending();
          const chunk = this.pending.shift();
          if (!chunk) {
            break;
          }
          const generation = this.generation;
          let buffer;
          try {
            buffer = await chunk.request;
          } catch (error) {
            // Перемотка отменила запрос: качаем уже с нового места
            if (isAbort(error) && generation !== this.generation) {
              continue;
            }
            throw error;
          }
          if (generation !== this.generation) {
            continue;
          }
          this.append(buffer, chunk.start);
        }
      } catch (error) {
        if (!isAbort(error)) {
          this.fail(error);
        }
      } finally {
        this.pumping = false;
      }
    }

    fillPending() {
      // Пока размер неизвестен, первый кусок качается один: он же скажет размер файла
      const limit = this.size === null ? 1 : PARALLEL_FETCHES;
      while (
        this.pending.length < limit &&
        (this.size === null || this.fetchOffset < this.size)
      ) {
        const start = this.fetchOffset;
        const stop = start + CHUNK_BYTES;
        const end = (this.size === null ? stop : Math.min(stop, this.size)) - 1;
        const request = this.fetchRange(start, end, this.controller.signal);
        // Отменённый при перемотке запрос никто не ждёт: его отказ не ошибка
        request.catch(() => {});
        this.pending.push({ start, request });
        this.fetchOffset = end + 1;
      }
    }

    /** Кусок файла; обрыв сети повторяется с нарастающей паузой */
    async fetchRange(start, end, signal) {
      for (let attempt = 0; ; attempt += 1) {
        const began = performance.now();
        try {
          const response = await fetch(fileUrl, {
            headers: { Range: `bytes=${start}-${end}` },
            signal,
            cache: "no-store",
          });
          if (response.status !== 206) {
            throw new FatalError(
              `сервер ответил ${response.status} вместо 206`,
            );
          }
          if (this.size === null) {
            this.size = totalSize(response);
            if (this.size === null) {
              throw new FatalError("сервер не сообщил размер файла");
            }
          }
          const buffer = await response.arrayBuffer();
          this.measure(buffer.byteLength, performance.now() - began);
          this.retrying = false;
          return buffer;
        } catch (error) {
          if (isAbort(error) || error instanceof FatalError) {
            throw error;
          }
          this.retrying = true;
          this.showStatus();
          await sleep(Math.min(1000 * 2 ** attempt, MAX_RETRY_DELAY_MS));
        }
      }
    }

    measure(bytes, elapsedMs) {
      const bps = (bytes * 8 * 1000) / Math.max(elapsedMs, 1);
      // Сглаживание: одна быстрая или медленная порция не дёргает оценку
      this.networkBps = this.networkBps
        ? this.networkBps * 0.7 + bps * 0.3
        : bps;
    }

    append(buffer, start) {
      buffer.fileStart = start;
      const next = this.mp4.appendBuffer(buffer);
      if (this.ready) {
        return;
      }
      this.chunksBeforeReady += 1;
      if (next > this.fetchOffset) {
        // moov в конце файла: MP4Box просит перескочить mdat и дочитать заголовок
        this.restartFetch(next);
        this.movedToMoov = true;
      } else if (this.chunksBeforeReady >= MAX_CHUNKS_BEFORE_READY) {
        throw new FatalError("в начале файла нет описания дорожек");
      }
    }

    onReady(info) {
      const tracks = [info.videoTracks[0], info.audioTracks[0]].filter(Boolean);
      const mimes = tracks.map(
        (track) =>
          `${track.type === "audio" ? "audio" : "video"}/mp4; codecs="${track.codec}"`,
      );
      const unsupported = mimes.find((mime) => !Source.isTypeSupported(mime));
      if (!info.videoTracks.length || unsupported) {
        this.fail(
          new FatalError(
            `кодек не поддерживается: ${unsupported || "нет видео"}`,
          ),
        );
        return;
      }
      this.tracks = tracks.map((track, index) => {
        const sourceBuffer = this.source.addSourceBuffer(mimes[index]);
        const entry = { id: track.id, sourceBuffer, queue: [] };
        sourceBuffer.addEventListener("updateend", () => this.drain(entry));
        const rate = track.nb_samples / (track.duration / track.timescale || 1);
        this.mp4.setSegmentOptions(track.id, entry, {
          nbSamples: Math.max(1, Math.round(rate * SEGMENT_SECONDS)),
        });
        return entry;
      });
      this.source.duration = info.duration / info.timescale;
      this.bitrate = this.size ? (this.size * 8) / this.source.duration : 0;
      const budgetSeconds = this.bitrate
        ? (BUFFER_BUDGET_BYTES * 8) / this.bitrate
        : MAX_AHEAD_SECONDS;
      this.aheadTarget = Math.max(
        MIN_AHEAD_SECONDS,
        Math.min(MAX_AHEAD_SECONDS, budgetSeconds),
      );
      for (const { user, buffer } of this.mp4.initializeSegmentation()) {
        user.queue.push({ buffer, sampleNum: 0 });
        this.drain(user);
      }
      this.ready = true;
      this.mp4.start();
      if (this.movedToMoov) {
        this.seekTo(video.currentTime || 0);
      }
    }

    onSegment(entry, buffer, sampleNum) {
      entry.queue.push({ buffer, sampleNum });
      this.drain(entry);
    }

    /** Отдать фрагменты в SourceBuffer по одному, пока он свободен */
    drain(entry) {
      const { sourceBuffer } = entry;
      if (sourceBuffer.updating || this.source.readyState === "closed") {
        return;
      }
      const segment = entry.queue.shift();
      if (!segment) {
        this.trimBehind(entry);
        this.endIfComplete();
        this.pump();
        return;
      }
      try {
        sourceBuffer.appendBuffer(segment.buffer);
        if (segment.sampleNum) {
          this.mp4.releaseUsedSamples(entry.id, segment.sampleNum);
        }
      } catch (error) {
        if (error.name === "QuotaExceededError") {
          // Память буфера кончилась: освобождаем просмотренное и повторяем позже
          entry.queue.unshift(segment);
          this.aheadTarget = Math.max(
            MIN_AHEAD_SECONDS,
            this.aheadTarget * QUOTA_BACKOFF,
          );
          this.trimBehind(entry, true);
          setTimeout(() => this.drain(entry), STATUS_INTERVAL_MS);
          return;
        }
        this.fail(error);
      }
    }

    trimBehind(entry, force = false) {
      const { sourceBuffer } = entry;
      const ranges = sourceBuffer.buffered;
      const keepFrom = video.currentTime - (force ? 2 : BEHIND_SECONDS);
      const stale =
        ranges.length && ranges.start(0) < keepFrom - (force ? 0 : 10);
      if (!sourceBuffer.updating && keepFrom > 0 && stale) {
        sourceBuffer.remove(0, keepFrom);
      }
    }

    finish() {
      if (!this.finished) {
        this.finished = true;
        this.mp4.flush();
      }
      this.endIfComplete();
    }

    endIfComplete() {
      const idle = this.tracks.every(
        (track) => !track.queue.length && !track.sourceBuffer.updating,
      );
      if (this.finished && idle && this.source.readyState === "open") {
        this.source.endOfStream();
      }
    }

    onSeeking() {
      if (this.stopped) {
        return;
      }
      if (this.ready) {
        const range = this.rangeAt(video.currentTime);
        const sameRange =
          range &&
          this.playingRange &&
          Math.abs(range.start - this.playingRange.start) < 1;
        if (!range) {
          this.seekTo(video.currentTime);
        } else if (!sameRange) {
          // Перемотка в другой загруженный отрезок: докачивать его, а не прежний
          this.seekTo(range.end);
        }
        this.playingRange = range;
      }
      this.pump();
    }

    /** Перемотка за пределы загруженного: качать с ближайшего ключевого кадра */
    seekTo(time) {
      const offset = this.seekOffset(time);
      // Фрагмент, который SourceBuffer уже принимает, ляжет на свою метку времени:
      // abort() не нужен, а во время remove() он ещё и бросает ошибку
      for (const track of this.tracks) {
        track.queue = [];
      }
      this.finished = false;
      this.restartFetch(offset);
      this.pump();
    }

    /**
     * Место в файле, с которого играются видео и звук после перемотки. MP4Box.seek
     * учитывает все дорожки, а дорожка глав из MKV держит единственный сэмпл в начале
     * файла: тогда перемотка качала бы фильм подряд с начала
     */
    seekOffset(time) {
      const offsets = this.tracks.map(
        ({ id }) =>
          this.mp4.seekTrack(time, true, this.mp4.getTrackById(id)).offset,
      );
      return this.mp4.stream.getEndFilePositionAfter(Math.min(...offsets));
    }

    restartFetch(offset) {
      this.generation += 1;
      this.controller.abort();
      this.controller = new AbortController();
      this.pending = [];
      this.fetchOffset = offset;
    }

    showStatus() {
      if (this.stopped) {
        return;
      }
      if (!this.ready) {
        show(this.retrying ? RECONNECTING : "Загружаю…");
        return;
      }
      const parts = [`Загружено вперёд: ${Math.round(this.ahead())} с`];
      if (this.retrying) {
        parts.push(RECONNECTING);
      }
      if (this.networkBps) {
        parts.push(
          `сеть ≈ ${(this.networkBps / BITS_IN_MBIT).toFixed(1)} Мбит/с`,
        );
      }
      if (this.bitrate) {
        parts.push(
          `видео ≈ ${(this.bitrate / BITS_IN_MBIT).toFixed(1)} Мбит/с`,
        );
      }
      show(parts.join(" · "));
    }

    fail(error) {
      if (this.stopped) {
        return;
      }
      this.stopped = true;
      this.controller.abort();
      clearInterval(this.statusTimer);
      playNatively(
        error && error.message ? error.message : String(error),
        video.currentTime,
      );
    }
  }

  class FatalError extends Error {}

  new BufferedStream().start();
})();
