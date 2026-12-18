"""
Тесты перевода текста поста в HTML редактора публикаций и обратно
"""

from services.common.post_html import html_to_text, text_to_html


def test_text_to_html_keeps_paragraphs_and_escapes_markup():
    """
    Пустая строка начинает абзац, перенос внутри абзаца сохраняется, разметка экранируется
    """
    assert text_to_html("Первый\nвторой\n\n  \n<b>жирный</b>") == (
        "<p>Первый<br>второй</p><p>&lt;b&gt;жирный&lt;/b&gt;</p>"
    )
    assert text_to_html("") == ""


def test_html_to_text_restores_plain_text():
    """
    Обратный перевод даёт исходный текст, а чужая разметка редактора убирается; пункты
    списка идут строками с «•»
    """
    text = "Первый\nвторой\n\n<b>жирный</b> & точка"
    assert html_to_text(text_to_html(text)) == text
    assert html_to_text("<p><strong>Важно</strong><br/>строка</p><ul><li>пункт</li></ul>") == (
        "Важно\nстрока\n\n• пункт"
    )
    assert html_to_text("") == ""


def test_html_to_text_keeps_paragraphs_and_lists():
    """
    Перевести разметку редактора в абзацы, переносы строк и пункты списка
    """
    html = (
        "<h2>Итоги</h2><p>Первая строка<br>вторая &amp; третья</p>"
        "<ul><li><p>один</p></li><li><p>два</p></li></ul><blockquote><p>цитата</p></blockquote>"
    )
    assert (
        html_to_text(html) == "Итоги\n\nПервая строка\nвторая & третья\n\n• один\n• два\n\nцитата"
    )
    assert html_to_text("<p>a</p><p></p><p>b</p>") == "a\n\nb"
