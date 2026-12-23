# n8n-nodes-payplug

![n8n-nodes-payplug: PayPlug card payments in your n8n workflows](https://raw.githubusercontent.com/NassimBenNsib/n8n-nodes-payplug/main/assets/banner.png)

> **Unofficial — not affiliated with, endorsed by, or supported by PayPlug.**
> The PayPlug name and logo belong to their owner and are used here only to identify the service this node connects to.

An [n8n](https://n8n.io) community node for [PayPlug](https://www.payplug.com), the French online payment provider. Create payment links, check, cancel and refund payments, and start workflows when PayPlug reports a payment or refund.

- [Installation](#installation)
- [Credentials](#credentials)
- [Operations](#operations)
- [Trigger](#trigger)
- [Testing](#testing)
- [Limitations](#limitations)
- [Development](#development)

## Installation

Requires **n8n 1.85 or newer** with community nodes enabled.

In n8n, go to **Settings → Community Nodes → Install** and enter `n8n-nodes-payplug`.
See the [n8n community nodes guide](https://docs.n8n.io/integrations/community-nodes/installation/) for details.

## Credentials

1. In the PayPlug portal, open **API keys**, choose **API Key**, pick **Test** or **Live**, and generate a key. It is shown only once: copy it right away.
2. In n8n, create a **PayPlug API** credential and paste the key.

PayPlug has one API address for test and live payments: the key decides. A legacy secret key (`sk_test_…` or `sk_live_…`) also works, but PayPlug says these will stop working in the coming months, so prefer an API key.

The connection test lists one payment. PayPlug refuses a wrong key (HTTP 401), which fails the test with PayPlug's message.

The node sends `PayPlug-Version: 2019-08-06`, the current version of the PayPlug API.

## Operations

All amounts are typed in **euros** and sent to PayPlug in cents, exactly (`42.07` → `4207`). At most 2 decimals; an amount computed in an expression, such as `{{ $json.price * $json.quantity }}`, is rounded to the cent when the difference is only floating-point noise. PayPlug only supports EUR.

### Payment → Create

Creates a payment and returns it, with `payment_url` (send the customer there), `id` and `paid`.

| Field | Rule |
|---|---|
| Amount (EUR) | from 0.30 to 20,000 |
| Email | required, up to 255 characters |
| First Name, Last Name | required, up to 100 characters each |

Options:
- **Address Line 1 and 2, Postcode, City, Country Code** (two letters, like `FR`), **Title**, **Mobile Phone Number** (international format, like `+33612345678`), **Language** (fr, en or it). These help card checks pass without extra steps, so fill them in when you have them.
- **Delivery Type:** how the order is delivered, for example *Digital Goods*. PayPlug needs shipping details for European card rules (PSD2); the node sends the customer details as both billing and shipping.
- **Return URL** and **Cancel URL:** where the customer goes after the payment page.
- **Notification URL:** paste the **PayPlug Trigger** Production URL here. Refunds of this payment are notified there too.
- **Send Link By:** PayPlug emails or texts the link, or you send it yourself (*Other*). The link then lasts 7 days instead of 15 minutes. SMS needs the mobile phone number.
- **Description:** shown to the customer, up to 80 characters.
- **Force 3-D Secure** and **Metadata** (your own key-value data).

Input is checked before PayPlug is called, so a typo fails fast with a message naming the field. Errors from PayPlug show its own message, and for invalid parameters the details, for example *"billing.email: …"*. With **Continue On Fail**, the item gets `error` and `description` with the same text.

### Payment → Get

Returns the payment with a `paid` flag (`true` when PayPlug reports `is_paid`), `payment_url`, `amount_refunded`, `is_refunded`, `failure` (code and message of a failed or cancelled payment) and the rest of PayPlug's payment object.

### Payment → Abort

Cancels a payment that is not paid yet, so its link can no longer be used.

### Refund → Create

Refunds a payment. Leave **Amount** out to refund the whole payment, or set a partial amount (at least 0.10 EUR). Metadata is optional.

PayPlug sometimes accepts a refund for longer processing (HTTP 202). If its answer is then not a refund, the node returns `accepted: true` with the `payment_id` and PayPlug's answer, instead of an error. Check the refund later with **Payment → Get** (`amount_refunded`), and don't retry it, or you may refund twice.

### Refund → Get

Returns a refund of a payment, by payment ID and refund ID.

## Trigger

**PayPlug Trigger** starts a workflow when PayPlug reports a payment update (paid, failed, expired) or a refund.

1. Add a **PayPlug Trigger** node with the same PayPlug credential, and copy its **Production URL**.
2. In **PayPlug → Payment → Create**, paste it into **Options → Notification URL**.
3. Activate the workflow.

PayPlug's notification only says which object changed, and it is not signed. As PayPlug advises, the trigger **fetches the payment or refund with your credential** and starts the workflow with what PayPlug returns. Only objects of your PayPlug account start the workflow, and a forged notification cannot fake a status. Payments keep PayPlug's own `notification` field (the URL and PayPlug's last delivery result).

| Situation | Response to PayPlug | Workflow |
|---|---|---|
| Payment or refund found | 200 | Runs with the object, `paid` for payments, and `received_notification` (what was received) |
| Not a payment or refund, a malformed ID, or an event you didn't select | 200 | Does not run |
| PayPlug does not know the object | 200 | Does not run |
| The notification doesn't match the object PayPlug returns (ID, payment or test/live mode) | 200 | Does not run |
| **Only Paid Payments** is on and the payment is not paid | 200 | Does not run |
| PayPlug unreachable, erroring, or the key is rejected | 500 | Does not run; n8n records a failed execution |

Anyone who knows a payment ID can post its notification again, and the trigger then reports that real payment again. Make your workflow act once per payment: mark the order as paid and skip orders already marked. Before you ship, check `amount` and `metadata` against your own records.

## Testing

Use a **Test** API key. Some of PayPlug's test cards:

| Card | Result |
|---|---|
| 4242 4242 4242 4242 (Visa) | Succeeds |
| 5017 6700 0000 1800 (MasterCard) | Succeeds |
| 4000 0000 0000 0051 (Visa) | Fails: `card_declined` |
| 4000 0000 0000 0077 (Visa) | Fails: `insufficient_funds` |

## Limitations

- Supported: create, get and abort payments; create and get refunds; payment and refund notifications.
- Not supported yet: saved cards, deferred payments (authorise, then capture), Oney instalments, other payment methods (Bancontact, iDEAL, …), installment plans, accounting reports, listing payments, and a shipping address different from the billing one.
- Not yet tested against the live PayPlug API with a real key; requests follow PayPlug's API reference and official PHP library.

## Development

```bash
npm install
npm run dev     # starts n8n locally with this node loaded
npm test        # unit tests
npm run lint    # n8n community-node rules (strict)
npm run build
```

Releases are published from GitHub Actions with npm provenance (`.github/workflows/publish.yml`), as n8n requires for community nodes. One-time setup: add an npm Trusted Publisher for this repository, or an `NPM_TOKEN` secret. Then run `npm run release`.

## License

[MIT](LICENSE.md)
