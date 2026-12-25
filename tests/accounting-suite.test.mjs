import assert from "node:assert";
import { readFileSync } from "node:fs";
import { invoiceTotals, parseBankCsv, docStatus, isOverdue } from "../src/lib/accounting.js";
let n=0; const ok=(c,m)=>{assert(c,m);n++;};
const t=invoiceTotals([{name:"Rice",qty:2,price:50000},{name:"x",qty:0,price:9}],7.5);
ok(t.subtotal===100000&&t.tax_amount===7500&&t.total===107500,"invoice totals+tax");
ok(docStatus(100,100,"sent")==="paid"&&docStatus(100,40,"sent")==="part_paid"&&docStatus(100,0,"open")==="open","status");
ok(isOverdue({due_on:"2026-01-01",status:"sent"},"2026-12-25"),"overdue");
const lines=parseBankCsv('date,description,amount\n2026-12-25,"Transfer, customer","50,000"\n2026-12-24,Rent,-20000\nbad,row,x');
ok(lines.length===2&&lines[0].amount===50000&&lines[1].amount===-20000,"bank csv");
const api=readFileSync(new URL("../functions/api/accounting.js",import.meta.url),"utf8");
for(const s of ["create_invoice","create_bill","create_po","receive_po","import_bank","run_recurring","payroll_run","time_entry","add_account","profitLoss","balance","cashflow","tax"])
  ok(api.includes(s),"api "+s);
ok(api.includes("never takes, processes or"),"records-only wording");
ok(!/paystack|stripe|flutterwave/i.test(api),"no payment processing added");
const page=readFileSync(new URL("../src/pages/Accounting.jsx",import.meta.url),"utf8");
for(const s of ["Invoices","Bills","Orders","Bank","Accounts","Payroll & time","Recurring","Copy client link"])
  ok(page.includes(s),"page "+s);
const mig=readFileSync(new URL("../migrations/0070_accounting.sql",import.meta.url),"utf8");
for(const s of ["acct_invoices","acct_bills","acct_purchase_orders","acct_bank_lines","acct_accounts","acct_recurring","acct_payroll_runs","acct_time_entries"])
  ok(mig.includes(s),"migration "+s);
console.log(`accounting-suite ${n} checks pass`);
