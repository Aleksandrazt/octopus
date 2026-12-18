"""
Проверки безопасной отдачи загруженных файлов без базы
"""

import pytest
from fastapi import HTTPException

from services.common.file_responses import image_response, stored_file_response
from services.common.files import StoredContent

INLINE = frozenset({"video/mp4", "application/pdf"})


@pytest.mark.parametrize(
    ("content_type", "file_name", "expected"),
    [
        ("video/mp4", "film.mp4", ("video/mp4", "inline", "sandbox")),
        ("application/pdf", "book.pdf", ("application/pdf", "inline", None)),
        (
            "application/x-fictionbook+xml",
            "book.fb2",
            ("application/octet-stream", "attachment", "sandbox"),
        ),
        ("text/html", None, ("application/octet-stream", "attachment", "sandbox")),
    ],
)
def test_stored_file_response_opens_only_allowed_types(tmp_path, content_type, file_name, expected):
    """
    Разрешённые типы открываются в браузере, остальные скачиваются; nosniff всегда
    """
    path = tmp_path / "file"
    path.write_bytes(b"x")
    response = stored_file_response(StoredContent(path, content_type, file_name), "нет", INLINE)

    media_type, disposition, policy = expected
    assert response.media_type == media_type
    assert response.headers["content-disposition"].startswith(disposition)
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers.get("content-security-policy") == policy


def test_image_response_keeps_image_inline_and_answers_404(tmp_path):
    """
    Изображение открывается в браузере под своим типом, отсутствующий файл даёт 404
    """
    path = tmp_path / "image"
    path.write_bytes(b"x")
    response = image_response(StoredContent(path, "image/png"), "нет")

    assert response.media_type == "image/png"
    assert "content-disposition" not in response.headers
    assert response.headers["x-content-type-options"] == "nosniff"
    with pytest.raises(HTTPException) as missing:
        image_response(None, "Нет картинки")
    assert missing.value.status_code == 404
