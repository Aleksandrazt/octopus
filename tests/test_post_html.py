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
    Обратный перевод даёт исходный текст, а чужая разметка редактора убирается
    """
    text = "Первый\nвторой\n\n<b>жирный</b> & точка"
    assert html_to_text(text_to_html(text)) == text
    assert html_to_text("<p><strong>Важно</strong><br/>строка</p><ul><li>пункт</li></ul>") == (
        "Важно\nстрока\n\nпункт"
    )
    assert html_to_text("") == ""
