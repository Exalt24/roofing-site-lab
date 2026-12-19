# QA agent run

Base: http://127.0.0.1:4321

The model proposed 10 cases; 10 passed validation and 0 were refused. 9 of 10 cases pass.

| Case | Result | Detail |
|---|---|---|
| home-heading-and-landmarks | pass |  |
| home-section-headings | pass |  |
| free-quote-link-goes-to-contact | fail | step 2: locator.getAttribute: Error: strict mode violation: getByRole('link', { name: 'Free quote' }) resolved to 2 elements: (heal: refused, the proposed locator css a:text-is("Free quote") matches 2 elements, a heal needs exactly one) |
| see-completed-projects-navigation | pass |  |
| services-link-navigation | pass |  |
| areas-link-navigation | pass |  |
| project-card-opens-detail | pass |  |
| service-link-opens-service-page | pass |  |
| click-to-call-links | pass |  |
| email-link-is-mailto | pass |  |
