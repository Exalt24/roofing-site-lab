// Imported first by the tests: a step that is meant to fail gives up after 600 ms instead of four seconds.
process.env.QA_STEP_TIMEOUT = "600";
