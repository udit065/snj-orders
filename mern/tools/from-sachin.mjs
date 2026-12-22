// Makes public/index.html from the Sachin Dashboard's page, so its screens and logic stay the
// same and a later version of it can be brought in by running this again:
//   node tools/from-sachin.mjs <path to sachin-dashboard/public/index.html>
// Every change is listed here. One that no longer finds its text stops the script, so nothing
// is silently left out. The data comes from server/dashboard.js through public/live.js.
import { readFileSync, writeFileSync } from "node:fs";
import { Script } from "node:vm";

const from = process.argv[2];
if (!from) { console.error("Give the path to Sachin Dashboard's index.html"); process.exit(1); }
let page = readFileSync(from, "utf8");

function change(old, now) {
  if (!page.includes(old)) { console.error(`Not found, the page has changed:\n  ${old.slice(0, 200)}`); process.exit(1); }
  page = page.split(old).join(now);
}

// --- name and icons ---
change("'Sachin Dashboard':'सचिन डैशबोर्ड'", "'SNJ Orders':'SNJ ऑर्डर्स'");
page = page.replace(/<meta name="claude:search"[^>]*>\n/, "");
change("Sachin Dashboard", "SNJ Orders");
change("<title>SNJ Orders</title>", `<title>SNJ Orders</title>
<meta name="theme-color" content="#0b0b0b">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">`);
change("<!-- live-website -->", "<!-- Made by tools/from-sachin.mjs from the Sachin Dashboard page. Change that script, not this file. -->");

// --- no Import data page: everything comes from Tally ---
page = page.replace(/\n\s*<a href="#import" data-v="import">.*<\/a>/, "");
if (page.includes('href="#import"')) { console.error("The Import data link is still there"); process.exit(1); }
change(", import: 'Import data'};\nfunction closeNav", "};\nfunction closeNav");
change("const can = k => !ACL ||", "const can = k => k === 'import' ? false : !ACL ||");
change('<button type="button" class="xb" id="payImp">', '<button type="button" class="xb" id="payImp" hidden>');
change("Connecting to saved data…", "Connecting…");
change("'सेव डाटा से जुड़ रहे हैं…'", "'जुड़ रहे हैं…'");
change("$('store').textContent = imports.length ? `${imports.length} saved import${imports.length > 1 ? 's' : ''}` : 'Ready to import';",
       "$('store').textContent = imports.length ? 'From Tally' : 'Waiting for the first data from Tally';");

// --- stock sale: Tally's own groups come with each row's level, so the tree isn't guessed ---
change("const ni = 0, qi = last(/qty|quantity/i)", "const lv = headers.indexOf('Level'), ni = 0, qi = last(/qty|quantity/i)");
change("a: ai >= 0 ? (num(r[ai]) || 0) : 0}; })", "a: ai >= 0 ? (num(r[ai]) || 0) : 0, l: lv >= 0 ? +r[lv] : 0, g: lv >= 0 && r[lv + 1] === 'group'}; })");
change("  for (let j = n - 1; j >= 0; j--) grp(j);\n", "  if (lv < 0) for (let j = n - 1; j >= 0; j--) grp(j);\n");
change("  while (i < n) { const g = grp(i); tops.push(", `  if (lv >= 0) {
    const open = [];
    for (const r of R) {
      open.length = r.l;
      const x = {name: r.name, q: r.g ? null : r.q, u: r.u, a: r.a, key: [...open, r].map(o => o.name.toLowerCase()).join(' › '), grp: r.g, kids: []};
      (r.l ? open[r.l - 1].kids : tops).push(x); open[r.l] = x; if (!r.l) total += r.a;
    }
  } else while (i < n) { const g = grp(i); tops.push(`);

// --- one financial year in Tally: show it, with last year as zero, and say so ---
change("function insSet(){ if (!cmpData) return; const O = cmpData.other[insKind]; cmpData.years = O || cmpData.syears; cmpData.fys = O ? Object.keys(O).sort().reverse() : cmpData.sfys; }",
  `function insSet(){ if (!cmpData) return; const O = cmpData.other[insKind]; cmpData.years = O || cmpData.syears; cmpData.fys = O ? Object.keys(O).sort().reverse() : cmpData.sfys; cmpData.noLast = '';
  if (cmpData.fys.length === 1) { const p = conPrevFy(cmpData.fys[0]); cmpData.noLast = p; cmpData.years = {...cmpData.years, [p]: []}; cmpData.fys = [...cmpData.fys, p]; } }`);
change("$('cmpNote').textContent = `Both years are compared for the same dates, ${per}, so the numbers are fair. FY ${B} full year is shown where it helps.`;",
  "$('cmpNote').textContent = cmpData.noLast ? `Tally has no entries for FY ${cmpData.noLast}, so last year shows as zero.` : `Both years are compared for the same dates, ${per}, so the numbers are fair. FY ${B} full year is shown where it helps.`;");
change("(sales.length >= 1 && dbkAny)", "sales.length >= 1");
change("`<p class=\"empty\">${cmpData.fys.length ? `Only FY ${esc(cmpData.fys[0])} of the ${R} is imported.` : `No ${R} is imported yet.`} Import the ${R} for at least two financial years (Import data) to compare them.</p>`",
  "`<p class=\"empty\">${hiL() ? 'Tally से अभी कोई एंट्री नहीं आई है।' : `No ${R} entries have come from Tally yet.`}</p>`");

change("  [/^([\\d,]+) saved imports?$/,", "  [/^Tally has no entries for FY (.+), so last year shows as zero\\.$/, (m, a) => `Tally में FY ${a} की कोई एंट्री नहीं है, इसलिए पिछला साल शून्य दिख रहा है।`],\n  [/^([\\d,]+) saved imports?$/,");

// --- opening or reloading the page on Comparison, Payment follow-up or Users stopped its script:
// they ask for the language before the line that sets it. So that line now comes first. ---
const LANG = "let LANG = 'en'; try { LANG = localStorage.getItem('crm.lang') === 'hi' ? 'hi' : 'en'; } catch (e) {}\n";
change(LANG, "");
page = page.replace(/<script>(?=[^<]*[\s\S]*function route\(\))/, () => `<script>\n${LANG}`);
if (page.split(LANG).length !== 2) { console.error("The language line was not moved"); process.exit(1); }

// --- wording: "import this file" becomes "from Tally". [English, new English, Hindi, new Hindi] ---
const WORDS = [
  ["Your sales reports appear here once Sales Registers for at least two financial years are imported. Go to Import data to add them.",
   "Your sales reports appear here once sales have come from Tally.",
   "कम से कम दो वित्त वर्षों के सेल रजिस्टर इंपोर्ट होने पर आपकी सेल रिपोर्ट यहाँ दिखेंगी। जोड़ने के लिए डाटा इंपोर्ट में जाइए।", "Tally से सेल आने पर आपकी सेल रिपोर्ट यहाँ दिखेंगी।"],
  ["Import the Stock Sale report for two financial years (Import data, pick the FY, then Stock Sale) to compare them here.",
   "Item-wise sales appear here once they have come from Tally.",
   "यहाँ तुलना देखने के लिए दो वित्त वर्षों की स्टॉक सेल रिपोर्ट इंपोर्ट करें (डेटा इंपोर्ट में FY चुनें, फिर Stock Sale)।", "Tally से आने पर आइटम-वार बिक्री यहाँ दिखेगी।"],
  ["Import the Receivable file (and the Payable file, for credits) in Import data to see this page.",
   "Outstanding bills appear here once they have come from Tally.",
   "यह पेज देखने के लिए Import data में Receivable फ़ाइल (और क्रेडिट के लिए Payable फ़ाइल) इंपोर्ट करें।", "Tally से आने पर बकाया बिल यहाँ दिखेंगे।"],
  ["Import the Receivable file in Import data to see this page.", "Bills to follow up appear here once they have come from Tally.",
   "यह पेज देखने के लिए Import data में Receivable फ़ाइल इंपोर्ट करें।", "Tally से आने पर फ़ॉलो-अप वाले बिल यहाँ दिखेंगे।"],
  ["Net receivable is what parties still owe us, from the Receivable file. Net payable is what we owe suppliers, from the Payable file. These are as of the day the files were imported, so the date range above does not change them.",
   "Net receivable is what parties still owe us, and net payable is what we owe suppliers. Both are the balances in Tally now, so the date range above does not change them.",
   "नेट रिसीवेबल यानी पार्टियों से अभी लेना बाकी, Receivable फ़ाइल से। नेट पेएबल यानी सप्लायर्स को देना, Payable फ़ाइल से। ये फ़ाइलें इंपोर्ट होने के दिन तक का हिसाब हैं,",
   "नेट रिसीवेबल यानी पार्टियों से अभी लेना बाकी। नेट पेएबल यानी सप्लायर्स को देना। दोनों Tally का अभी का हिसाब हैं,"],
  ["Import the Payable file to see this", "Not come from Tally yet", "यह देखने के लिए Payable फ़ाइल इंपोर्ट करें", "Tally से अभी नहीं आया"],
  ["Payment: average payment days and outstanding will show here once the Receivable file is imported.",
   "Payment: average payment days and outstanding will show here once bills have come from Tally.",
   "Receivable फ़ाइल इंपोर्ट होने के बाद यहाँ दिखेंगे।", "Tally से बिल आने के बाद यहाँ दिखेंगे।"],
  ["Bill-wise receivables, imported ${showDt(at)}.", "Bill-wise receivables from Tally, ${showDt(at)}.", "${showDt(at)} को इंपोर्ट किया।", "${showDt(at)} को Tally से।"],
  ["Receivables imported ${", "Receivables from Tally, ${"],
  ["every page, imports and managing users.", "every page and managing users.", "सारे पेज, इंपोर्ट और यूज़र मैनेज करना।", "सारे पेज और यूज़र मैनेज करना।"],
  ["Only people added here can sign in. Import data and Users are for admins only.", "Only people added here can sign in. The Users page is for admins only.",
   "डेटा इंपोर्ट और यूज़र सिर्फ़ एडमिन के लिए हैं।", "यूज़र पेज सिर्फ़ एडमिन के लिए है।"],
  [" · Import last year\\'s Stock Sale to compare", " · Tally has no sales for last year to compare",
   " · तुलना के लिए पिछले साल की स्टॉक सेल इंपोर्ट करें", " · तुलना के लिए Tally में पिछले साल की सेल नहीं है"],
  ["Import a Sales, Purchase, Receipt or Payment Register (Import data) and this report fills in by itself.", "This report fills in by itself once entries have come from Tally.",
   "Import data में Sales, Purchase, Receipt या Payment Register import करें, यह रिपोर्ट अपने आप बन जाएगी।", "Tally से एंट्री आने पर यह रिपोर्ट अपने आप बन जाएगी।"],
  ["${miss.join(', ')} for FY ${V.fy} ${miss.length > 1 ? 'are' : 'is'} not imported yet, so", "${miss.join(', ')} for FY ${V.fy} ${miss.length > 1 ? 'have' : 'has'} no entries from Tally, so",
   "अभी import नहीं हुआ, इसलिए", "में Tally से कोई एंट्री नहीं है, इसलिए"],
  ["Import a Stock Sale file in Import data to see item-wise contribution.", "Item-wise contribution shows once item sales have come from Tally.",
   "आइटम वाइज़ के लिए Import data में Stock Sale import करें।", "Tally से आइटम की सेल आने पर यह दिखेगा।"],
  ["Import a Sales Register in Import data to see this report.", "This report shows once sales have come from Tally.",
   "Import data में Sales Register import करें।", "Tally से सेल आने पर यह रिपोर्ट दिखेगी।"],
  ["Item-wise comes from the Stock Sale files (Finished Goods, without Online and Export), so it covers the whole period of each file;",
   "Item-wise comes from the items on each sale in Tally (Finished Goods, without Online and Export) and covers the whole year so far;"],
  ["Import a Sales Register and a Receipt Register (or Day Book) in Import data to see this report.", "This report shows once sales and receipts have come from Tally.",
   "Import data में Sales Register और Receipt Register (या Day Book) import करें।", "Tally से सेल और रिसीट आने पर यह रिपोर्ट दिखेगी।"],
  ["Import the Receivable file in Import data to see this report.", "This report shows once outstanding bills have come from Tally."],
  ["From the Receivable file of ", "From Tally, "],
  ["credits in the Receivable file (", "credits in Tally ("],
  ["Import the Chart of Accounts to see agent, salesman, GSTIN and more.", "The ledger list has not come from Tally yet."],
  ["Import Distributor contacts to see phone and address.", "No phone or address has come from Tally yet."],
  ["No contact details found for this name in Distributor contacts.", "Tally has no phone or address for this name."],
  ["Import the Chart of Accounts to see who is under this name.", "The ledger list has not come from Tally yet."],
  ["Your saved data can’t be reached yet. Your data is safe. Try loading the page again.", "The data can’t be reached yet. Try loading the page again.",
   "आपका सेव किया डेटा अभी नहीं मिल रहा। आपका डेटा सुरक्षित है। पेज दोबारा लोड करके देखें।", "डेटा अभी नहीं मिल रहा। पेज दोबारा लोड करके देखें।"],
  ["Loading your saved data…", "Loading…", "सेव किया डेटा लोड हो रहा है…", "लोड हो रहा है…"],
  ["Saved data can’t be opened right now. Your data is safe. Tap Try again in a moment.", "The data can’t be opened right now. Tap Try again in a moment."],
  ["Preview only: sign in to save imports", "Not connected"],
  ["Sign in to claude.ai and open the dashboard again, or tap Try again.", "Tap Try again.", "claude.ai पर साइन इन करके डैशबोर्ड दोबारा खोलें या \"फिर से कोशिश करें\" दबाएँ।", "\"फिर से कोशिश करें\" दबाएँ।"],
];
for (const [en, newEn, hi, newHi] of WORDS) {
  change(en, newEn);
  if (hi) change(hi, newHi);
}
change("'Connecting…':'जुड़ रहे हैं…',", "'Connecting…':'जुड़ रहे हैं…','From Tally':'Tally से','Waiting for the first data from Tally':'Tally से पहला डेटा आने का इंतज़ार है',");

for (const [, js] of page.matchAll(/<script>([\s\S]*?)<\/script>/g)) new Script(js);  // throws if a change broke the code
writeFileSync(new URL("../public/index.html", import.meta.url), page);
console.log(`public/index.html written (${Math.round(page.length / 1024)} KB)`);
