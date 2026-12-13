# Test OTP login

Test OTP is enabled by default for the client testing build. No new environment
variable or NODE_ENV change is required, including when NODE_ENV is production.
Rebuild and restart the backend after deploying the code. Keep the existing
database, JWT and other application settings. No APK or API address change is needed.

Use the app's normal login flow: enter any valid phone number with country code,
tap Continue, then enter `123456`. Resend also works without SMS/WhatsApp or
Twilio credentials. Each challenge expires after five minutes and is consumed
once. Existing roles and profile completion are preserved; a new number still
needs to complete profile setup. Banned or suspended accounts remain blocked.

This testing configuration allows anyone with the fixed code to sign into any
active account after requesting a challenge. Before using real accounts, set
`TEST_OTP_ENABLED=false` and restart the backend to restore real OTP delivery.
An existing explicit `false` continues to disable test OTP.

Run the authentication regression suite with `npm run test:otp`.
