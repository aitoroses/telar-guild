# Send a word to a role

Read the notice with `telar read`. Check the case and `telar status`. Leave a running turn or scheduled host retry alone. If the same builder still owes a result after the retry, check the contract, current budget and any earlier recovery message. Send one word only if new evidence or a concrete next step can help. A word grants no approval, extra attempt or budget.

Adapt this example to the evidence and save it as `word.json` in your workspace.

```json
{
  "to": "builder",
  "kind": "word",
  "payload": {
    "brief": {
      "headline": "Check the interrupted measurement",
      "context": "The last update reported two completed samples. The host retry ended without a result.",
      "ask": "Check the process and saved samples. Report the result or the blocker.",
      "options": [
        {
          "id": "continue",
          "label": "Continue from verified work",
          "consequence": "Preserve valid samples and finish only the remaining authorized steps."
        },
        {
          "id": "stop",
          "label": "Report the blocker",
          "consequence": "If the evidence or budget is insufficient, report what is missing without repeating the run."
        }
      ],
      "recommendation": { "optionId": "continue", "reason": "The samples may still be usable." },
      "evidence": [],
      "urgency": "normal"
    }
  }
}
```

Use the actual case ID. From your seat, run `telar send c-000002 word.json --dry-run`. Check for `DELIVERED` to the intended seat. Recheck that the debt and recipient are unchanged before running `telar send c-000002 word.json` once. The dry run records nothing. If delivery is pending, withheld or uncertain, check the case before taking another action.
