#!/usr/bin/env python3
"""Проверка словарей из js/words.js."""
import re
import sys
from collections import Counter
from pathlib import Path

WORDS_FILE = Path(__file__).resolve().parent.parent / "js" / "words.js"
MINIMUM = {"ANSWERS": 300, "ALLOWED": 500}


def read_list(source, name):
    match = re.search(rf"const {name} = `(.*?)`", source, re.S)
    if not match:
        sys.exit(f"Не найден список {name}")
    return match.group(1).split()


def main():
    source = WORDS_FILE.read_text(encoding="utf-8")
    lists = {name: read_list(source, name) for name in MINIMUM}
    errors = []
    for name, words in lists.items():
        if len(words) < MINIMUM[name]:
            errors.append(f"{name}: слов {len(words)}, нужно не меньше {MINIMUM[name]}")
        # [а-я] не включает «ё», поэтому она тоже считается ошибкой
        errors += [f"{name}: неверное слово «{w}»" for w in words if not re.fullmatch("[а-я]{5}", w)]
        errors += [f"{name}: дубликат «{w}»" for w, n in Counter(words).items() if n > 1]
        print(f"{name}: {len(words)}")

    # Игра принимает объединение списков; проверяем, что ответы в него входят и списки не пересекаются
    valid = set(lists["ANSWERS"]) | set(lists["ALLOWED"])
    errors += [f"ответ «{w}» не входит в допустимые" for w in lists["ANSWERS"] if w not in valid]
    errors += [f"«{w}» есть в обоих списках" for w in sorted(set(lists["ANSWERS"]) & set(lists["ALLOWED"]))]
    print(f"Всего допустимых: {len(valid)}")

    if "const VALID = new Set([...ANSWERS, ...ALLOWED])" not in (WORDS_FILE.parent / "game.js").read_text(encoding="utf-8"):
        errors.append("game.js: допустимые слова должны включать ANSWERS и ALLOWED")

    if errors:
        print("\n".join(errors))
        sys.exit(1)
    print("Ошибок нет")


if __name__ == "__main__":
    main()
