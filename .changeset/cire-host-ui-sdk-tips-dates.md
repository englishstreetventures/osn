---
"@cire/host": patch
---

The icon tooltips and the date picker run on UI SDK's popover in place of Kobalte, with the same look. A tooltip stays open while the pointer moves onto it. The date picker opens inside the event drawer and takes presses there on browsers without the Popover API, Escape inside it closes the picker and not the drawer, and Tab from its last button moves on to the next field instead of dropping the focus to the page.
