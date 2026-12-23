# Changelog

## 0.1.0

- PayPlug API credential (API key or legacy secret key) with a connection test.
- PayPlug node: Payment → Create (amount in euros, customer, address, delivery type, return/cancel/notification URLs, link by email or SMS, description, 3-D Secure, metadata), Get (adds `paid` and `payment_url`) and Abort; Refund → Create (full or partial) and Get.
- PayPlug Trigger: receives payment and refund notifications, fetches the object with your credential, event filter and "Only Paid Payments" option.
