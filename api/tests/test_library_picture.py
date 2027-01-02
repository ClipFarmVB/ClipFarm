"""CF-581: the Library's picture of each game, and what it costs to build."""
import asyncio
import uuid
from datetime import datetime, timezone
from types import SimpleNamespace

import pytest

pytest.importorskip("fastapi")
pytest.importorskip("sqlalchemy")

from app.models.clip import ActionType  # noqa: E402
from app.models.game import GameStatus  # noqa: E402
from app.routers import games  # noqa: E402
from app.schemas.game import GameOut  # noqa: E402

OWNER = uuid.uuid4()


def _game():
    return SimpleNamespace(
        id=uuid.uuid4(), title="g", status=GameStatus.ready,
        created_at=datetime.now(timezone.utc), condensed_video_url=None,
    )


def _clip(game, start, score, thumb="t", labels=(), action=ActionType.spike, confidence=0.9):
    return SimpleNamespace(
        game_id=game.id, start_time=start, end_time=start + 5, highlight_score=score,
        thumbnail_url=thumb and f"https://pub.invalid/{thumb}.jpg",
        labels=list(labels), action_type=action, confidence=confidence,
    )


class _DB:
    """Answers the games query, then the clips one, and counts both."""

    def __init__(self, rows, clips):
        self.answers = [rows, clips]
        self.queries = 0

    async def execute(self, _q):
        answer = self.answers[self.queries]
        self.queries += 1
        if self.queries == 1:
            return SimpleNamespace(scalars=lambda: SimpleNamespace(all=lambda: answer))
        return iter(answer)


@pytest.fixture(autouse=True)
def _signed(monkeypatch):
    monkeypatch.setattr(games.storage, "presign_from_stored_url", lambda url, **_: f"{url}?signed")


def _list(rows, clips):
    db = _DB(rows, clips)
    return asyncio.run(games.list_games(OWNER, db)), db


def test_the_picture_is_the_best_play_and_the_marks_are_in_order():
    g = _game()
    [out], _ = _list([g], [_clip(g, 1, 0.6, "a"), _clip(g, 10, 0.94449, "b"), _clip(g, 20, None, "c")])
    assert out.poster_url == "https://pub.invalid/b.jpg?signed"
    assert out.rally_marks == [(1, 6, 0.6), (10, 15, 0.944), (20, 25, None)]
    assert out.clip_count == 3


def test_a_removed_clip_is_not_the_picture_or_a_mark():
    g = _game()
    [out], _ = _list([g], [
        _clip(g, 1, 0.99, "removed", labels=["not_an_action"]),
        _clip(g, 5, 0.98, "unclassified", action=ActionType.unknown, confidence=0.0),
        _clip(g, 10, 0.6, "kept"),
    ])
    assert out.poster_url == "https://pub.invalid/kept.jpg?signed"
    assert [m[0] for m in out.rally_marks] == [10]
    assert out.clip_count == 3, "the count is every clip, as it was"


def test_a_game_with_no_clips_has_no_picture():
    [out], _ = _list([_game()], [])
    assert (out.poster_url, out.rally_marks, out.clip_count) == (None, [], 0)


def test_a_best_play_with_no_thumbnail_leaves_the_picture_to_the_next():
    g = _game()
    [out], _ = _list([g], [_clip(g, 1, 0.9, None), _clip(g, 10, 0.6, "b")])
    assert out.poster_url == "https://pub.invalid/b.jpg?signed"


@pytest.mark.parametrize("n", [1, 40])
def test_the_number_of_queries_does_not_grow_with_the_library(n):
    rows = [_game() for _ in range(n)]
    out, db = _list(rows, [_clip(g, 1, 0.5) for g in rows])
    assert len(out) == n
    assert db.queries == 2


def test_only_the_list_carries_the_picture():
    assert not {"poster_url", "rally_marks"} & set(GameOut.model_fields)
