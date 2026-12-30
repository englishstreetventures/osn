---
"@cire/api": patch
"@cire/host": patch
---

The couple's enquiry inbox shows a vendor's reply or quote when they come back to the tab, with the pages they loaded, the open conversation, their draft and the focus kept, and a screen reader says that the message has arrived. An enquiry open at the time stays open while the wedding has it. After a reply the enquiry takes its date and place from the server: the answer to a couple's reply carries the enquiry beside the message, and a later quote already in the inbox stays. A reply to an enquiry deleted while it was on its way answers 404 `enquiry_not_found`. Load more reads the inbox again first when its rows are out of date, and a server error on it keeps the inbox, the open conversation and the draft. Opening an enquiry redraws only the rows that change.
