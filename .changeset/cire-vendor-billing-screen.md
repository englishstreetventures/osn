---
"@cire/vendor": minor
"@cire/api": minor
---

The vendor portal gains a Billing view for each organisation, beside its listing, where an admin subscribes to Cire Vendor Pro through Stripe Checkout or manages an existing subscription through the Stripe customer portal. The view says where Vendor Pro stands (free, trial, active, ending, past due, on hold, ended or given by Cire), offers the plans only where there is nothing to manage, holds a returning customer to the currency they paid in, and after Checkout reads billing again until Stripe confirms the subscription. The listing view leads with one line when a payment has failed. cire-api's billing read now says whether the enquiry gate is enforced, and Checkout and the customer portal now return to the portal's root, naming the organisation and how the vendor left Stripe.
