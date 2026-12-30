---
"@shared/infra": patch
---

Adds the support inbox's host, the Musubi support Worker's secret inventory row and the MusubiSupport service target. A dev deploy refuses SUPPORT_ACCESS_TEAM unless it is a host alone, and SUPPORT_OPERATOR_EMAIL unless it is one address.
