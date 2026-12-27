import pytest

from benny_voice.text import integer, ordinal, speakable, year


@pytest.mark.parametrize(
    ("written", "said"),
    [
        ("**Done!** 🎉", "Done!"),
        ("See [the PR](https://github.com/a/b/pull/42).", "See the PR."),
        ("- first\n- second `item_two`", "first. second item two."),
        ("## Status\nAll good", "Status. All good"),
        ("```js\nlet x = 1\n```\nThat is it.", "That is it."),
        ("| a | b |\n|---|---|\n| 1 | 2 |", "a, b. one, two."),
        ("snake_case stays words", "snake case stays words"),
        ("👨‍👩‍👧 hi 1️⃣", "hi"),
        ("😺", ""),
        ("", ""),
        ("---", ""),
        ("It's 3:05 PM. Dinner next.", "It's three oh five P M. Dinner next."),
        ("Home by 18:30", "Home by six thirty P M"),
        ("Up at 07:00", "Up at seven A M"),
        ("Back at 5 p.m. tomorrow", "Back at five P M tomorrow"),
        ("Midnight is 00:00", "Midnight is twelve A M"),
        ("It is 21°C", "It is twenty-one degrees Celsius"),
        ("-5°", "minus five degrees"),
        ("12 km/h and 1 kg", "twelve kilometers per hour and one kilogram"),
        ("1h30m left", "one hour thirty minutes left"),
        ("5m 20s left", "five minutes twenty seconds left"),
        ("40% done", "forty percent done"),
        ("$4.50 and $1.2M", "four dollars and fifty cents and one point two million dollars"),
        ("v1.2.3 on 2026-12-25", "one point two point three on December twenty-fifth, twenty twenty-six"),
        ("1,234 tests in 5-10 mins", "one thousand two hundred thirty-four tests in five to ten minutes"),
        ("42/60 pass", "forty-two out of sixty pass"),
        ("the 21st", "the twenty-first"),
        ("PR #42", "PR number forty-two"),
        ("T3 Code and MP3", "T3 Code and MP3"),
        ("4K and 3D", "four K and three D"),
        ("2*3", "two times three"),
        ("cats & dogs", "cats and dogs"),
        ("Yes — go", "Yes, go"),
        ("Call 555-1234", "Call five five five, one two three four"),
        ("Call (416) 555-0199.", "Call four one six, five five five, zero one nine nine."),
        ("Due 12/25/2026", "Due December twenty-fifth, twenty twenty-six"),
        ("Dec 25", "December twenty-fifth"),
        ("9:00-10:30", "nine o'clock to ten thirty"),
        ("1/2 cup and 3/4 tsp", "one half cup and three quarters teaspoon"),
        ("16:9", "sixteen to nine"),
        ("C# and C++", "C sharp and C++"),
        ("in `app.ts:42`", "in app.ts forty-two"),
        ("Marching 4 miles", "Marching four miles"),
        ("Mar. 3", "March third"),
    ],
)
def test_speakable(written, said):
    assert speakable(written) == said


def test_no_digits_or_markup_survive():
    text = speakable("# 9 `a` *b* 10:15 30% $5 3.14 100000 [x](y) 2026 <b>k</b> 12/25")
    assert not set(text) & set("0123456789#*`[]<>%$")


def test_words():
    assert integer(0) == "zero"
    assert integer(1_000_001) == "one million one"
    assert ordinal(12) == "twelfth"
    assert ordinal(30) == "thirtieth"
    assert year(1905) == "nineteen oh five"
    assert year(2000) == "two thousand"


def test_hostile_text_is_quick():
    import time

    started = time.perf_counter()
    for text in ("*" * 2000, "[" * 2000, "1," * 1000, "<" * 2000, "`a" * 1000, "1:" * 1000, "_a" * 1000):
        speakable(text)
    assert time.perf_counter() - started < 1
