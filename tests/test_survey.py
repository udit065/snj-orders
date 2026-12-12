"""The data-map survey: what Tally holds, read only, names and counts only."""
import datetime as dt
import os
import sys
import threading
from http.server import HTTPServer

import pytest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path[:0] = [os.path.join(ROOT, "bridge"), os.path.dirname(os.path.abspath(__file__))]

import bridge  # noqa: E402
import fake_tally  # noqa: E402
import survey  # noqa: E402
import tally  # noqa: E402

REPLIES = {
    "SNJGroups": '<GROUP NAME="Sundry Creditors"><PARENT>Current Liabilities</PARENT></GROUP>'
                 '<GROUP NAME="Job Workers"><PARENT>Sundry Creditors</PARENT></GROUP>'
                 '<GROUP NAME="Sundry Debtors"><PARENT>Current Assets</PARENT></GROUP>'
                 '<GROUP NAME="Direct Expenses"><PARENT></PARENT></GROUP>',
    "SNJLedgers": '<LEDGER NAME="Cotton Mills"><PARENT>Sundry Creditors</PARENT></LEDGER>'
                  '<LEDGER NAME="Ramesh Stitching"><PARENT>Job Workers</PARENT></LEDGER>'
                  '<LEDGER NAME="Agarwal Hosiery"><PARENT>Sundry Debtors</PARENT></LEDGER>'
                  '<LEDGER NAME="Stitching Charges"><PARENT>Direct Expenses</PARENT></LEDGER>'
                  '<LEDGER NAME="Freight"><PARENT>Direct Expenses</PARENT></LEDGER>',
    "SNJStockGroups": '<STOCKGROUP NAME="Bra"><PARENT></PARENT></STOCKGROUP>'
                      '<STOCKGROUP NAME="Cloth"><PARENT></PARENT></STOCKGROUP>',
    "SNJStockCategorys": '<STOCKCATEGORY NAME="Finished"><PARENT></PARENT></STOCKCATEGORY>',
    "SNJUnits": '<UNIT NAME="Doz"/><UNIT NAME="Kg"/>',
    "SNJGodowns": '<GODOWN NAME="Main Location"><PARENT></PARENT></GODOWN>'
                  '<GODOWN NAME="At Ramesh Stitching"><PARENT></PARENT><ISEXTERNAL>Yes</ISEXTERNAL></GODOWN>',
    "SNJVchTypes": '<VOUCHERTYPE NAME="Sales Order"><PARENT>Sales Order</PARENT></VOUCHERTYPE>'
                   '<VOUCHERTYPE NAME="Material Out"><PARENT>Material Out</PARENT></VOUCHERTYPE>'
                   '<VOUCHERTYPE NAME="Stitching Out"><PARENT>Material Out</PARENT></VOUCHERTYPE>'
                   '<VOUCHERTYPE NAME="Job Work Out Order"><PARENT>Job Work Out Order</PARENT></VOUCHERTYPE>'
                   '<VOUCHERTYPE NAME="Stock Journal-Cutting"><PARENT>Stock Journal</PARENT></VOUCHERTYPE>'
                   '<VOUCHERTYPE NAME="Journal"><PARENT>Journal</PARENT></VOUCHERTYPE>'
                   '<VOUCHERTYPE NAME="Payment"><PARENT>Payment</PARENT></VOUCHERTYPE>',
    "SNJCount": '<VOUCHER><VOUCHERTYPENAME>Stitching Out</VOUCHERTYPENAME><DATE>20261020</DATE></VOUCHER>'
                '<VOUCHER><VOUCHERTYPENAME>Stitching Out</VOUCHERTYPENAME><DATE>20261012</DATE></VOUCHER>'
                '<VOUCHER><VOUCHERTYPENAME>Stock Journal-Cutting</VOUCHERTYPENAME><DATE>20261018</DATE></VOUCHER>',
    "SNJFlow": '<VOUCHER><DATE>20261020</DATE><VOUCHERTYPENAME>Stitching Out</VOUCHERTYPENAME>'
               '<VOUCHERNUMBER>SO-1</VOUCHERNUMBER><PARTYLEDGERNAME>Ramesh Stitching</PARTYLEDGERNAME>'
               '<ALLINVENTORYENTRIES.LIST><STOCKITEMNAME>Cut Bra Panel</STOCKITEMNAME><ACTUALQTY> 50 Doz</ACTUALQTY>'
               '<BATCHALLOCATIONS.LIST><GODOWNNAME>At Ramesh Stitching</GODOWNNAME><BATCHNAME>Lot 44</BATCHNAME>'
               '</BATCHALLOCATIONS.LIST></ALLINVENTORYENTRIES.LIST></VOUCHER>'
               '<VOUCHER><DATE>20261018</DATE><VOUCHERTYPENAME>Stock Journal-Cutting</VOUCHERTYPENAME>'
               '<VOUCHERNUMBER>SJC-9</VOUCHERNUMBER><NARRATION>Lot 44</NARRATION>'
               '<INVENTORYENTRIESOUT.LIST><STOCKITEMNAME>Cotton Lycra 160</STOCKITEMNAME><ACTUALQTY> 60 Kg</ACTUALQTY>'
               '<BATCHALLOCATIONS.LIST><GODOWNNAME>Cutting Floor</GODOWNNAME></BATCHALLOCATIONS.LIST></INVENTORYENTRIESOUT.LIST>'
               '<INVENTORYENTRIESIN.LIST><STOCKITEMNAME>Cut Bra Panel</STOCKITEMNAME><ACTUALQTY> 50 Doz</ACTUALQTY>'
               '<BATCHALLOCATIONS.LIST><GODOWNNAME>Cut Stock</GODOWNNAME></BATCHALLOCATIONS.LIST></INVENTORYENTRIESIN.LIST>'
               '</VOUCHER>',
}
LE = '<ALLLEDGERENTRIES.LIST><LEDGERNAME>{}</LEDGERNAME><AMOUNT>{}</AMOUNT>{}</ALLLEDGERENTRIES.LIST>'
BILL = '<BILLALLOCATIONS.LIST><BILLTYPE>{}</BILLTYPE></BILLALLOCATIONS.LIST>'
REPLIES["SNJMoney"] = (
    '<VOUCHER><DATE>20261005</DATE><VOUCHERTYPENAME>Journal</VOUCHERTYPENAME><PARTYLEDGERNAME>Ramesh Stitching'
    '</PARTYLEDGERNAME><NARRATION>Stitching 120 doz @ 18 lot 44</NARRATION>'
    + LE.format("Stitching Charges", "-2160.00", "") + LE.format("Ramesh Stitching", "2160.00", "") + '</VOUCHER>'
    '<VOUCHER><DATE>20261001</DATE><VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>'
    + LE.format("Ramesh Stitching", "-1000.00", BILL.format("On Account")) + LE.format("Cash", "1000.00", "") + '</VOUCHER>'
    '<VOUCHER><DATE>20261008</DATE><VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>'
    + LE.format("Ramesh Stitching", "-1160.00", BILL.format("Agst Ref")) + LE.format("Cash", "1160.00", "") + '</VOUCHER>'
    '<VOUCHER><DATE>20261009</DATE><VOUCHERTYPENAME>Payment</VOUCHERTYPENAME>'
    + LE.format("Cotton Mills", "-50000.00", "") + LE.format("Bank", "50000.00", "") + '</VOUCHER>')
ITEMS_RICH = ('<STOCKITEM NAME="001 SPORT BRA"><PARENT>Bra</PARENT><CATEGORY>Finished</CATEGORY>'
              '<BASEUNITS>Doz</BASEUNITS><ISBATCHWISEON>Yes</ISBATCHWISEON></STOCKITEM>'
              '<STOCKITEM NAME="Cotton Lycra 160"><PARENT>Cloth</PARENT><BASEUNITS>Kg</BASEUNITS></STOCKITEM>')
ITEMS_BOM = ('<STOCKITEM NAME="001 SPORT BRA"><MULTICOMPONENTLIST.LIST><COMPONENTLISTNAME>Default</COMPONENTLISTNAME>'
             '<COMPONENTBASICQTY> 1 Doz</COMPONENTBASICQTY>'
             '<MULTICOMPONENTITEMLIST.LIST><STOCKITEMNAME>Cotton Lycra 160</STOCKITEMNAME>'
             '<ACTUALQTY> 1.25 Kg</ACTUALQTY></MULTICOMPONENTITEMLIST.LIST>'
             '<MULTICOMPONENTITEMLIST.LIST><STOCKITEMNAME>Cloth Waste</STOCKITEMNAME><NATUREOFITEM>Scrap</NATUREOFITEM>'
             '<ACTUALQTY> 0.1 Kg</ACTUALQTY></MULTICOMPONENTITEMLIST.LIST></MULTICOMPONENTLIST.LIST></STOCKITEM>'
             '<STOCKITEM NAME="Cotton Lycra 160"></STOCKITEM>')


def fake_post(sent, items_answer_rich=True):
    def post(xml):
        sent.append(xml)
        assert "<TALLYREQUEST>Export</TALLYREQUEST>" in xml and "Import" not in xml
        if "SNJStockItems" in xml:
            if "MultiComponentList" in xml:
                body = ITEMS_BOM
            elif not items_answer_rich:  # an unknown field: Tally answers zero rows
                body = "" if "IsBatchWiseOn" in xml else ITEMS_RICH.replace("<ISBATCHWISEON>Yes</ISBATCHWISEON>", "")
            else:
                body = ITEMS_RICH
        else:
            body = next((v for k, v in REPLIES.items() if f'NAME="{k}"' in xml), "")
        return tally.parse_xml(f"<ENVELOPE>{body}</ENVELOPE>")
    return post


def test_survey_reads_what_the_data_map_needs():
    sent = []
    s = survey.read(fake_post(sent), "Test", days=90, today=dt.date(2026, 10, 31))
    assert s["company"] == "Test" and (s["from"], s["to"]) == ("2026-08-02", "2026-10-31")
    assert all("<SVCURRENTCOMPANY>Test</SVCURRENTCOMPANY>" in x for x in sent)  # every request names Test
    assert [c["name"] for c in s["creditors"]] == ["Cotton Mills", "Ramesh Stitching"]  # under Sundry Creditors only
    assert s["items"][0] == {"name": "001 SPORT BRA", "group": "Bra", "category": "Finished", "unit": "Doz",
                             "batches": True}
    assert [g["name"] for g in s["godowns"] if g["with_third_party"]] == ["At Ramesh Stitching"]
    assert s["units"] == ["Doz", "Kg"]
    vt = {v["name"]: v for v in s["voucher_types"]}
    assert (vt["Stitching Out"]["base"], vt["Stitching Out"]["count"]) == ("Material Out", 2)
    assert vt["Job Work Out Order"]["count"] == 0
    assert vt["Sales Order"]["count"] is None and s["counts_ok"] is True  # only job work types are counted
    count = next(x for x in sent if 'NAME="SNJCount"' in x)
    assert 'NAME="SNJTypes"' in count and "Sales Order" not in count
    assert s["last_entry"] == "2026-10-20" and s["flows_ok"] is True
    flow = next(x for x in sent if 'NAME="SNJFlow"' in x)
    assert '$$Date:"20261013"' in flow and '$$Date:"20261020"' in flow  # a week back from the last entry
    money = next(x for x in sent if 'NAME="SNJMoney"' in x)
    assert '$$Date:"20260905"' in money and '$$Date:"20261020"' in money  # 45 days back from the last entry
    f = {x["name"]: x for x in s["flows"]}
    assert vt["Stock Journal-Cutting"]["count"] == 1  # counted by its name, though it's a Stock Journal
    cut = f["Stock Journal-Cutting"]
    assert (cut["from"], cut["to"], cut["items_out"], cut["items_in"]) == (
        [("Cutting Floor", 1)], [("Cut Stock", 1)], [("Cotton Lycra 160", 1)], [("Cut Bra Panel", 1)])
    out = f["Stitching Out"]
    assert out["parties"] == [("Ramesh Stitching", 1)] and out["batches"] == [("Lot 44", 1)] and out["units"] == ["Doz"]
    assert out["samples"][0]["lines"] == [{"side": "moved", "item": "Cut Bra Panel", "qty": 50.0, "unit": "Doz",
                                           "godowns": ["At Ramesh Stitching"]}]
    assert s["bom"] == [{"item": "001 SPORT BRA", "list": "Default", "per_qty": 1.0, "per_unit": "Doz",
                         "components": [{"item": "Cotton Lycra 160", "qty": 1.25, "unit": "Kg"}]}]  # scrap left out
    assert s["bom_items"] == 1
    assert s["charge_ledgers"] == ["Stitching Charges"]  # Freight isn't a making charge
    assert s["makers_ok"] is True and [m["name"] for m in s["makers"]] == ["Ramesh Stitching"]  # not Cotton Mills
    m = s["makers"][0]
    assert (m["processes"], m["charges"], m["charged"]) == (["Stitching Charges"], 1, 2160.0)
    assert (m["payments"], m["paid"], m["advances"], m["pay_gap_days"], m["paid_how_often"]) == (2, 2160.0, 1, 7, "weekly")
    assert s["rate_basis"] == {"doz": 1, "pcs": 0}
    assert s["charge_samples"][0]["narration"] == "Stitching 120 doz @ 18 lot 44"
    money = next(x for x in sent if 'NAME="SNJMoney"' in x)
    assert "Sales" not in money and "Receipt" not in money  # no customer money is read
    assert s["notes"] == []
    # No amounts are asked for.
    assert not any(f in x for x in sent if 'NAME="SNJMoney"' not in x for f in ("Amount", "ClosingBalance", "Rate"))
    text = "\n".join(survey.summary(s))
    assert "Items: 2 in 2 stock groups, 1 kept by batch" in text and "Stitching Out (2)" in text
    assert "parties: Ramesh Stitching (1)" in text and "Ramesh Stitching: Stitching Charges" in text


def test_survey_falls_back_when_tally_doesnt_know_a_field():
    s = survey.read(fake_post([], items_answer_rich=False), "Test", today=dt.date(2026, 10, 31))
    assert [i["name"] for i in s["items"]] == ["001 SPORT BRA", "Cotton Lycra 160"]
    assert s["items"][0]["batches"] is False
    assert any(n.startswith("StockItem: Tally didn't answer") for n in s["notes"])


def test_bom_is_unknown_when_tally_doesnt_answer():
    post = fake_post([])

    def no_bom(xml):
        if "MultiComponentList" in xml:
            return tally.parse_xml("<ENVELOPE></ENVELOPE>")
        return post(xml)
    s = survey.read(no_bom, "Test", today=dt.date(2026, 10, 31))
    assert s["bom_items"] is None and any(n.startswith("BOM:") for n in s["notes"])
    assert "Items with a BOM: unknown" in survey.summary(s)


def test_no_job_work_types_means_no_job_work_request():
    sent = []
    post = fake_post(sent)

    def without_job_work(xml):
        if 'NAME="SNJVchTypes"' in xml:
            sent.append(xml)
            return tally.parse_xml('<ENVELOPE><VOUCHERTYPE NAME="Sales Order"><PARENT>Sales Order</PARENT>'
                                   '</VOUCHERTYPE></ENVELOPE>')
        return post(xml)
    s = survey.read(without_job_work, "Test", today=dt.date(2026, 10, 31))
    assert s["flows"] == [] and not any("SNJFlow" in x for x in sent)


@pytest.fixture()
def cfg(tmp_path):
    srv = HTTPServer(("127.0.0.1", 0), fake_tally.Handler)
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    yield {"tally_url": f"http://127.0.0.1:{srv.server_port}", "company": "Test", "timeout": 30,
           "survey_days": 90, "state_file": str(tmp_path / "state.json")}
    srv.shutdown()


def test_bridge_sends_the_survey_once_a_day(cfg, monkeypatch):
    calls = []
    monkeypatch.setattr(bridge, "bridge_call", lambda c, path, body=None: calls.append((path, body)) or {})
    state = {}
    bridge.send_survey(cfg, state)
    assert [p for p, _ in calls] == ["survey"]
    assert calls[0][1]["company"] == "Test" and calls[0][1]["items"]  # read from the fake Tally over HTTP
    bridge.send_survey(cfg, state)  # same day: not again
    assert len(calls) == 1
    state["survey_at"] -= 25 * 3600
    bridge.send_survey(cfg, state)
    assert len(calls) == 2


def test_failed_survey_waits_a_day_and_blank_company_is_never_surveyed(cfg, monkeypatch):
    def down(c, path, body=None):
        raise OSError("website down")
    monkeypatch.setattr(bridge, "bridge_call", down)
    state = {}
    with pytest.raises(OSError):
        bridge.send_survey(cfg, state)
    assert state["survey_at"]  # not retried every 3 minutes
    calls = []
    monkeypatch.setattr(bridge, "bridge_call", lambda c, path, body=None: calls.append(path))
    bridge.send_survey({**cfg, "company": None}, {})
    assert calls == []
