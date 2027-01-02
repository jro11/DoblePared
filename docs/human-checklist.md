# What only a person can do

## Before phase 0

- [x] GitHub repository with `main` and `develop` protected.
- [x] Docker, Git, Java 25 and Node 24 on the machine.
- [x] Orca with at least two agents working, and the documentation MCP in each.
- [x] Decide the public name of the product: **Doble Pared** (2026-12-23). Technical identifiers use `doblepared`. The Java package and the database keep the neutral name `courtbooking`, so a change of name does not touch them.

## Before phase 1 ends

The owner decided on 2026-12-22 to get the VM and the domain once the MVP works. Until then, T-109 is proved with Docker on the local machine, and nothing is deployed.

- [ ] A VM for the demo (2 cores and 4 GB are enough) and SSH access. Oracle Always Free and Azure for Students were the free options found in December 2026; check their conditions again.
- [ ] The domain `doblepared.com.ar` (chosen on 2026-12-23) with `demo.` pointing to the VM. Ports 80 and 443 open.
- [ ] The contact address for security and privacy: in `docs/05-security.md` and instead of `privacidad@example.com` in `frontend/public/i18n/home/es.json` and `en.json`.
- [ ] The password of the demo, only as a hash in the server's `.env` (the runbook of T-113 says how).
- [ ] A place outside the VM for the encrypted backups, and an external monitor for the health check.
- [ ] The secrets of the server, in its own `.env` and with a copy in a password manager: database, signature of the links, passphrase of the backups. The runbook says how to make each one.
- [ ] In GitHub, the environment `demo` with the SSH secrets of the runbook. `prod` waits for a real club and its own server. Last of all, the variable `DEPLOY_ENABLED=true`: until it exists, no merge publishes anything.
- [x] Confirm the player benefits of spec 09. Accepted on 2026-12-22.

## Before phase 2

- [ ] Application in the Mercado Pago developer panel, with Checkout Pro.
- [ ] The **test** Access Token of that application in `.env`. Never in the repository or in a chat with an agent. Mercado Pago creates the test credentials with the application, and says that test accounts are not necessary to try an integration (read on 2027-01-02); create a test buyer only if T-201 needs it.
- [ ] Webhook in test mode with the event "Order (Mercado Pago)" to `/api/v1/webhooks/mercado-pago`, and its secret in `.env`. It needs the HTTPS address of the tunnel of T-201, so it is done when that task starts.
- [ ] An account with an email provider and the domain verified (SPF, DKIM). It does not block T-202, which is tested with Mailpit, only the first deployment that sends real emails.

## Before a real club or a real payment

These are legal and tax matters. The documents say what we know, but a professional has to confirm them.

- [ ] Who collects the deposit: the club, with its own Mercado Pago account. See "Before a second real club" in the vision.
- [ ] Invoices and tax registration, if you charge the club.
- [ ] Terms of use and privacy policy, reviewed.
- [ ] Registration of the database with the AAIP (Ley 25.326).
- [ ] "Botón de arrepentimiento" (Disposición 954/2025) and how it applies to a court booked for a fixed date.
- [ ] A written agreement with the club: what it includes, support, what happens to the data if it ends.
- [ ] Production credentials only on the server, and a real payment of a small amount, with its refund.
