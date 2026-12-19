# QA agent run

Base: http://127.0.0.1:4321

The model proposed 12 cases; 12 passed validation and 0 were refused. 11 of 12 cases pass.

| Case | Result | Detail |
|---|---|---|
| home-h1-visible | pass |  |
| home-landmarks-present | pass |  |
| home-section-headings | fail | step 2: locator.innerText: Error: strict mode violation: locator('h2') resolved to 4 elements: (heal: not-asked, a expect_text failure is never healed: a changed expectation is a bug until a person says otherwise) |
| home-project-cards-listed | pass |  |
| nav-services | pass |  |
| nav-completed-projects | pass |  |
| nav-areas | pass |  |
| free-quote-cta | healed | passed after a heal, review it |
| project-card-opens-detail | pass |  |
| service-link-opens-detail | pass |  |
| click-to-call-link | healed | passed after a heal, review it |
| email-link-correct | pass |  |

## Heals to review

- free-quote-cta: {"role":"link","name":"Free quote"} became {"role":"link","name":"Get a free quote"} (The control still exists. In the supplied element list, 'Free quote' (nav) and 'Get a free quote' (hero) both link to /contact/. The old name 'Free quote' is a substring of both, which caused the strict mode violation. 'Get a free quote' appears in exactly one listed link, so it resolves to one element and reaches the same contact page. I could not run the locator on a live page. The only host in the data is seabreeze-roofing.example, and the lookup failed with 'No such host is known', so this rests on the element list alone.)
- click-to-call-link: {"css":"a[href^='tel:']"} became {"role":"link","name":"Call 604 555-0142"} (The tel link is still on the page. a[href^='tel:'] matched several links (the header '604 555-0142', the 'Call 604 555-0142' button and the footer link), all with href tel:+1-604-555-0142, which is the value step 3 checks. The link named 'Call 604 555-0142' is unique among the listed elements. I could not re-run step 3 myself. This working directory is empty and has no test runner, and the site URL wasn't given, so the harness has to re-run it with this locator.)
