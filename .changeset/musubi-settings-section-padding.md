---
"@musubi/social": patch
---

Every Settings tab's card is `Card padding="section"`, 12px inside on a phone, so on a 320px screen the authenticator's setup row is 262px and each of its six code boxes 40.3px, over the 40px floor. From 768px the cards keep 20px.
