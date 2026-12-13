# Test OTP login

On the backend used for APK testing, set:

```env
NODE_ENV=test
TEST_OTP_ENABLED=true
```

Rebuild and restart that backend after deploying the code. Keep the existing
database, JWT and other application settings. No APK or API address change is needed.

Use the app's normal login flow: enter any valid phone number with country code,
tap Continue, then enter `123456`. Resend also works without SMS/WhatsApp or
Twilio credentials. Each challenge expires after five minutes and is consumed
once. Existing roles and profile completion are preserved; a new number still
needs to complete profile setup. Banned or suspended accounts remain blocked.

This mode requires both the explicit flag and `NODE_ENV=test` or
`NODE_ENV=development`. It is disabled by default and never enabled with
`NODE_ENV=production`. To restore real OTP delivery, remove the flag or set
`TEST_OTP_ENABLED=false`, then restart the backend.

Run the authentication regression suite with `npm run test:otp`.
