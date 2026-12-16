# Policies for Ledger (hidden sources)

Added December 16, 2026 at Eddie's request: CNB's policies (first six HR policies, then the bank's full 2026 set of
about 66 policies from Eddie's Research folder) sit behind The 601 so Ledger can answer employees' questions from them.
They are not pages on the site.

## Who sees what

| | Administrators | Everyone else |
|---|---|---|
| Policies for Ledger page (`#/admin/policies`, button on The 601, Admin Desk row) | Yes | No |
| Open or download a policy file | Yes (every download is in the audit log) | No |
| Ask Ledger a policy question | Yes | Yes, for policies open to them |

Each policy has a **Ledger answers** setting: Everyone, Officers and executives, Executives only, or Administrators
only. Eddie (Dec 16 2026): everyone, for every policy, for now; he'll revisit the split later.

Ledger's answer has a **Source** link that names the policy, the section, the page (PDFs) and the effective date.
There is no link to the file.

## How Ledger answers

- Only from the **current version** of each policy that is switched on and open to the person asking.
- The full set is over 170,000 words, so each question gets only the sections that best match it (keyword ranking
  over policy name, section heading and words, with everyday words like PTO and dress code matched to the policy
  wording), up to about 7,000 words. `src/policy-search.js`.
- Says what the policy says. Never decides how it applies to someone, never says whether something is a violation or
  a claim, never gives legal advice, never uses outside knowledge of the law.
- Arbitration, ADA and accommodations, harassment, discrimination, discipline, termination, leave and benefits
  answers end by pointing to Human Resources, and every policy answer carries the note: *"This is general information
  from CNB's HR policies, not legal advice. For your own situation, talk with Human Resources."*
- Reporting questions get the reporting steps and contacts exactly as the policy states them (for example EthicsPoint).
- Bank operations and compliance answers carry: *"This is general information from CNB's internal policies, not
  legal advice. For a specific customer, account or transaction, check with your supervisor or the Compliance
  department."*
- If the policies don't answer an HR question, Ledger sends the person to Human Resources; other policy questions go
  to their supervisor or Compliance (not the Culture Committee).

## Adding or replacing a policy

1. Admin Desk > HR Policies for Ledger (or The 601 > HR Policies).
2. **Choose files**: PDF or Word (.docx). A whole folder at once is fine; copies like "Policy (1).pdf" next to
   "Policy.pdf" are skipped. A file whose name matches a policy already here is added as its new version.
   Press **Save all** (or Save on each). Nothing is saved until you do.
3. Check the name and the effective date (read from the "Approved by the Board" line when there is one) and the
   section list. Pages that are pictures (for example the Handbook's page 20 Pay Transparency poster) are flagged,
   because Ledger can't read them.
4. When a new version comes out, open the policy and use **Replace with a new version** with its effective date.
   Ledger switches right away; old versions stay listed and can be made current again or deleted.

Old Word files (`.doc`, the pre-2007 format) can't be read: save them as .docx or PDF first. A file named `.doc`
that is really a .docx inside (like the 2026 Suspected Misconduct policy) reads fine.

## Switches

- **Ledger answers from these policies** (top of the page): turns every policy answer off at once.
- **Stop using in Ledger** (on one policy): leaves that policy out.

## Where the code is

- `src/policy-text.js`: reads Word files and splits text into cited sections.
- `src/modules/policies.js`: tables, Administrator-only routes, and `ledgerItems()` for Ledger.
- `src/assistant.js`: HR rules, the HR note, the "ask Human Resources" line.
- `public/mods/policies.js`: the admin pages (PDF text is read in the admin's browser with our own copy of pdf.js).
- `test/policies.test.js`.
