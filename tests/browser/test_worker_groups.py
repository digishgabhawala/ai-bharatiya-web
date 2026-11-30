import json

from playwright.sync_api import expect

from tests.browser.conftest import mock_platform, sign_in

ME = {"user_id": "u1", "email": "asha@example.com", "display_name": "Asha", "avatar_url": None,
      "status": "approved", "is_admin": False, "apps": ["queue"]}
GROUP = {
    "id": "g1", "name": "College friends", "created_at": "2026-11-30T10:00:00Z", "my_role": "owner",
    "share_tasks": False, "serve_tasks": True,
    "members": [
        {"user_id": "u1", "email": "asha@example.com", "role": "owner", "share_tasks": False,
         "serve_tasks": True, "joined_at": "2026-11-30T10:00:00Z"},
        {"user_id": "u2", "email": "ravi@example.com", "role": "member", "share_tasks": True,
         "serve_tasks": False, "joined_at": "2026-11-30T11:00:00Z"},
    ],
}


def _api(page, calls, groups=None, placement="groups", history=None):
    state = {"groups": groups if groups is not None else [GROUP]}

    def handle(route):
        req = route.request
        calls.append((req.method, req.url.split("/api/queue")[1], req.post_data))
        path = req.url.split("/api/queue")[1]
        if req.method == "GET" and path == "/worker-groups":
            body = {"placement": placement, "groups": state["groups"]}
        elif req.method == "POST" and path.endswith("/invites"):
            body = {"code": "tqg_INVITESECRET", "expires_at": "2026-12-07T10:00:00Z"}
        elif req.method == "POST" and path == "/worker-groups":
            state["groups"] = [*state["groups"], {**GROUP, "id": "g2", "name": json.loads(req.post_data)["name"],
                                                  "share_tasks": False, "serve_tasks": False}]
            body = {"id": "g2"}
        elif req.method == "DELETE":
            state["groups"] = []
            return route.fulfill(status=204)
        else:
            body = {}
        route.fulfill(content_type="application/json", body=json.dumps(body))
    page.route("**/api/queue/worker-groups**", handle)
    page.route("**/api/queue/worker-keys/history", lambda r: r.fulfill(
        content_type="application/json", body=json.dumps(history or [])))
    page.route("**/api/queue/worker-keys", lambda r: r.fulfill(content_type="application/json", body="[]"))


def _open(page, site):
    sign_in(page)
    page.goto(f"{site}/account")
    expect(page.get_by_role("heading", name="Worker groups")).to_be_visible()


def test_a_group_shows_its_switches_and_members(page, site):
    calls = []
    mock_platform(page, me=ME)
    _api(page, calls)
    _open(page, site)
    card = page.get_by_role("article", name="College friends")
    expect(card.get_by_label("Let this group's machines run my tasks")).not_to_be_checked()
    expect(card.get_by_label("Let my machines run this group's tasks")).to_be_checked()
    expect(card).to_contain_text("ravi@example.com (shares tasks)")
    expect(card).to_contain_text("asha@example.com (owner, serves tasks)")
    expect(page.get_by_text("has not switched group sharing on")).to_be_hidden()


def _wait_for(page, condition):
    for _ in range(40):
        if condition():
            return
        page.wait_for_timeout(50)
    raise AssertionError("condition not met")


def test_a_switch_saves_only_that_choice(page, site):
    calls = []
    mock_platform(page, me=ME)
    _api(page, calls)
    _open(page, site)
    page.get_by_role("article", name="College friends").get_by_label(
        "Let this group's machines run my tasks").check()
    _wait_for(page, lambda: any(c[0] == "PATCH" for c in calls))
    patches = [(c[1], json.loads(c[2])) for c in calls if c[0] == "PATCH"]
    assert patches == [("/worker-groups/g1/me", {"share_tasks": True})]


def test_an_owner_creates_an_invite_code_shown_once(page, site):
    calls = []
    mock_platform(page, me=ME)
    _api(page, calls)
    page.add_init_script(
        "window.__copied = [];"
        "Object.defineProperty(navigator, 'clipboard', {value: {writeText: async (t) => {"
        " window.__copied.push(t) }}});")
    _open(page, site)
    page.get_by_role("button", name="Make invite code").click()
    panel = page.get_by_role("region", name="Invite code")
    expect(panel).to_contain_text("tqg_INVITESECRET")
    expect(panel).to_contain_text("works once, for 7 days")
    panel.get_by_role("button", name="Copy code").click()
    expect(panel.get_by_role("status")).to_have_text("Code copied.")
    assert page.evaluate("window.__copied") == ["tqg_INVITESECRET"]
    panel.get_by_role("button", name="Done").click()
    expect(page.get_by_text("tqg_INVITESECRET")).to_have_count(0)


def test_create_join_and_delete_need_the_right_steps(page, site):
    calls = []
    mock_platform(page, me=ME)
    _api(page, calls, groups=[])
    _open(page, site)
    expect(page.get_by_text("You are not in any group.")).to_be_visible()
    page.get_by_label("New group", exact=True).fill("Work")
    page.get_by_role("button", name="Start group").click()
    expect(page.get_by_role("article", name="Work")).to_be_visible()
    page.get_by_label("Code from a friend").fill("tqg_FRIENDCODE")
    page.get_by_role("button", name="Join group").click()
    _wait_for(page, lambda: sum(c[0] == "POST" for c in calls) == 2)
    posts = [(c[1], json.loads(c[2])) for c in calls if c[0] == "POST"]
    assert posts == [("/worker-groups", {"name": "Work"}), ("/worker-groups/join", {"code": "tqg_FRIENDCODE"})]
    card = page.get_by_role("article", name="Work")
    card.get_by_role("button", name="Delete group").click()
    confirm = card.get_by_role("group", name="Delete Work? Everyone leaves it.")
    confirm.get_by_role("button", name="Cancel").click()
    assert not [c for c in calls if c[0] == "DELETE"]
    card.get_by_role("button", name="Delete group").click()
    card.get_by_role("button", name="Yes, delete group").click()
    expect(page.get_by_text("You are not in any group.")).to_be_visible()
    assert [c[1] for c in calls if c[0] == "DELETE"] == ["/worker-groups/g2/me"]


def test_the_page_says_when_group_sharing_is_not_on_yet(page, site):
    mock_platform(page, me=ME)
    _api(page, [], placement="open")
    _open(page, site)
    expect(page.get_by_text("has not switched group sharing on yet")).to_be_visible()


def test_history_lists_what_ran_and_ignores_malformed_rows(page, site):
    mock_platform(page, me=ME)
    _api(page, [], history=[
        {"task_id": "t1", "task_type": "showrun_render", "event": "completed", "worker_id": "asha-pc",
         "created_at": "2026-11-30T10:05:00Z"},
        {"task_id": "t1", "task_type": "showrun_render", "event": "claimed", "worker_id": "asha-pc",
         "created_at": "2026-11-30T10:00:00Z"},
        {"id": "k1", "name": "not an event"},
    ])
    _open(page, site)
    table = page.locator("#worker-history-table")
    expect(table.get_by_role("row")).to_have_count(3)
    expect(table).to_contain_text("Finished")
    expect(table).to_contain_text("showrun_render")
    expect(table).to_contain_text("asha-pc")
