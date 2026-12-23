"""The office dashboard's data out of Tally: registers, ledger list, payables, last year."""
import datetime as dt
import os
import sys
import urllib.error
import xml.etree.ElementTree as ET

sys.path[:0] = [os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "bridge")]

import accounts
import bridge
import fake_tally
import registers
from test_accounts import cfg  # noqa: F401


def october(cfg):
    types = bridge.account_types(bridge.voucher_types(cfg))
    return bridge.read_account_chunk(cfg, types, set(), dt.date(2026, 10, 1), dt.date(2026, 10, 31))


def test_register_rows(cfg):  # noqa: F811
    _, rows, items = october(cfg)
    got = {r["number"]: (r["base"], r["party"], r["dr"], r["cr"]) for r in rows}
    assert got == {  # the cancelled receipt, the optional purchase and the journal are left out
        "SNJ/26-27/2201": ("Sales", "Agarwal Hosiery", 5040, 0),
        "R/118": ("Receipt", "Agarwal Hosiery", 0, 3000),
        "P/4": ("Payment", "Cotton Mills", 9000, 0),
        "CM/881": ("Purchase", "Cotton Mills", 0, 30000),
        "SO/26-27/0412": ("Sales Order", "Agarwal Hosiery", 4800, 0),
    }
    assert items == [{"date": "2026-10-14", "party": "Agarwal Hosiery", "item": "001 SPORT BRA (28X40)-(Doz)", "unit": "Doz", "qty": 4, "amount": 4800}]


def test_returns_are_taken_off_items_and_many_parties_give_many_rows():
    line = ("<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>A</STOCKITEMNAME><RATE>10/Pcs</RATE><AMOUNT>{a}</AMOUNT>"
            "<ACTUALQTY>{q} Pcs</ACTUALQTY></ALLINVENTORYENTRIES.LIST>")
    led = "<ALLLEDGERENTRIES.LIST><LEDGERNAME>{n}</LEDGERNAME><AMOUNT>{a}</AMOUNT></ALLLEDGERENTRIES.LIST>"
    v = "<VOUCHER VCHTYPE='{t}'><DATE>20261001</DATE><VOUCHERNUMBER>1</VOUCHERNUMBER><PARTYLEDGERNAME>P</PARTYLEDGERNAME>{x}</VOUCHER>"
    root = ET.fromstring("<E>" + v.format(t="Sales", x=led.format(n="P", a=-50) + line.format(a=50, q=5))
                         + v.format(t="Credit Note", x=led.format(n="P", a=20) + line.format(a=-20, q=2))
                         + v.format(t="Receipt", x=led.format(n="P", a=30) + led.format(n="Q", a=70) + led.format(n="Bank", a=-100))
                         + "</E>")
    rows, items = registers.parse_registers(root, {})
    assert [(r["base"], r["party"], r["dr"], r["cr"]) for r in rows] == [
        ("Sales", "P", 50, 0), ("Credit Note", "P", 0, 20), ("Receipt", "P", 0, 30), ("Receipt", "Q", 0, 70)]
    assert [(i["party"], i["qty"], i["amount"]) for i in items] == [("P", 3, 30)]


def test_customers_sit_under_their_agent():
    parent = {"Sundry Debtors": "Current Assets", "AGENT RAVI": "Sundry Debtors", "Ravi - Bihar": "AGENT RAVI",
              "Debtors - Rajasthan": "Sundry Debtors", "Sundry Creditors": "Current Liabilities", "Cloth": "Sundry Creditors"}
    assert registers.place("Ravi - Bihar", parent) == ("AGENT RAVI", "customer")
    assert registers.place("Debtors - Rajasthan", parent) == ("Sundry Debtors - Debtors - Rajasthan", "customer")
    assert registers.place("Sundry Debtors", parent) == ("Sundry Debtors", "customer")
    assert registers.place("Cloth", parent) == ("Cloth", "supplier")
    assert registers.place("Sales Accounts", parent) == ("Sales Accounts", "other")


def test_ledger_list_goes_once_a_day(cfg, monkeypatch):  # noqa: F811
    sent = []
    monkeypatch.setattr(bridge, "bridge_call", lambda c, path, body=None: sent.append((path, body)) or {"ok": True})
    state = {}
    bridge.send_ledgers(cfg, state)
    bridge.send_ledgers(cfg, state)
    assert [p for p, _ in sent] == ["ledgers"]
    by = {l["name"]: l for l in sent[0][1]["ledgers"]}
    assert by["Mehta & Sons"]["state"] == "Rajasthan" and by["Cotton Mills"]["kind"] == "supplier"


def test_an_unread_report_is_not_sent_as_no_bills(cfg, monkeypatch):  # noqa: F811
    def broken(*a, **k):
        raise bridge.tally.TallyError("no such report")
    monkeypatch.setattr(bridge.tally, "post", broken)
    assert bridge.read_bills(cfg, "Bills Payable") is None


def sync(cfg, monkeypatch, books):
    sent = []
    today = type("D", (dt.date,), {"today": classmethod(lambda c: dt.date(2026, 10, 26))})
    monkeypatch.setattr(fake_tally, "BOOKS_FROM", books)
    monkeypatch.setattr(fake_tally, "vouchers_between", lambda lo, hi, name="": fake_last_year(lo, hi))
    monkeypatch.setattr(bridge, "bridge_call", lambda c, path, body=None: sent.append((path, body)) or {"ok": True})
    monkeypatch.setattr(accounts.dt, "date", today)
    state = {}
    bridge.sync_accounts(cfg, state, bridge.voucher_types(cfg), deadline=float("inf"))
    return [b for p, b in sent if p == "registers" and b["from"] < "2026-04-01"], sent, state


def fake_last_year(lo, hi):
    if not lo <= "20260110" <= hi:
        return "<ENVELOPE></ENVELOPE>"
    return ("<ENVELOPE><VOUCHER VCHTYPE='Sales'><DATE>20260110</DATE><VOUCHERNUMBER>9</VOUCHERNUMBER>"
            "<PARTYLEDGERNAME>Agarwal Hosiery</PARTYLEDGERNAME><LEDGERENTRIES.LIST><LEDGERNAME>Agarwal Hosiery</LEDGERNAME>"
            "<AMOUNT>-100</AMOUNT></LEDGERENTRIES.LIST></VOUCHER></ENVELOPE>")


def test_last_year_is_copied_when_the_books_have_it(cfg, monkeypatch):  # noqa: F811
    old, sent, state = sync(cfg, monkeypatch, "20250401")
    assert [r["number"] for b in old for r in b["rows"]] == ["9"]
    assert all(b["to"] < "2026-04-01" for b in old)
    assert not [b for p, b in sent if p == "accounts" and b["from"] < "2026-04-01"]  # distributors' accounts: this year only
    assert "next" not in state["accounts"]["last_year"]


def test_last_year_is_skipped_when_the_books_start_this_year(cfg, monkeypatch):  # noqa: F811
    old, _, state = sync(cfg, monkeypatch, "20260401")
    assert old == [] and state["accounts"]["last_year"]["done_at"]


def test_no_request_can_change_tally(cfg):  # noqa: F811
    october(cfg)
    bridge.read_bills(cfg, "Bills Payable")
    bridge.last_year_from(cfg, dt.date(2026, 4, 1))
    assert all("<TALLYREQUEST>Export</TALLYREQUEST>" in r for r in fake_tally.REQUESTS)


def test_an_older_website_does_not_stop_the_accounts(cfg, monkeypatch):  # noqa: F811
    sent = []

    def old_site(c, path, body=None):
        if path in ("registers", "payables", "ledgers"):
            raise urllib.error.HTTPError("http://site", 404, "Not found", {}, None)
        sent.append(path)
        return {"ok": True}
    monkeypatch.setattr(bridge, "bridge_call", old_site)
    monkeypatch.setattr(accounts.dt, "date", type("D", (dt.date,), {"today": classmethod(lambda c: dt.date(2026, 10, 26))}))
    bridge.sync_accounts(cfg, {}, bridge.voucher_types(cfg), deadline=float("inf"))
    assert sent.count("accounts") >= 2
