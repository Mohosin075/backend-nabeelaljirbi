import dotenv from "dotenv";
import path from "path";

dotenv.config({ path: path.join(process.cwd(), ".env") });

export default {
  env: process.env.NODE_ENV,
  port: process.env.PORT || 8003,
  cors_origin: process.env.CORS_ORIGIN || "http://localhost:7028",
  testOtp: {
    enabled: process.env.TEST_OTP_ENABLED !== "false",
  },
  url: {
    frontend_url: process.env.FRONTEND_URL,
    backend_url: process.env.BACKEND_URL,
    image_url: process.env.BACKEND_IMAGE_URL,
  },

  twilio: {
    authToken: process.env.TWILIO_AUTH_TOKEN,
    accountSid: process.env.TWILIO_ACCOUNT_SID,
    phoneNumber: process.env.TWILIO_PHONE_NUMBER,
    serviceSid: process.env.TWILIO_SERVICE_SID,
  },

  jwt: {
    jwt_secret: process.env.JWT_SECRET,
    expires_in: process.env.EXPIRES_IN,
    refresh_token_secret: process.env.REFRESH_TOKEN_SECRET,
    refresh_token_expires_in: process.env.REFRESH_TOKEN_EXPIRES_IN,
  },
  emailSender: {
    email: process.env.EMAIL || process.env.EMAIL_USER,
    app_pass: process.env.APP_PASS || process.env.EMAIL_PASS,
    host: process.env.EMAIL_HOST || "smtp.gmail.com",
    port: Number(process.env.EMAIL_PORT) || 587,
    from: process.env.EMAIL_FROM || process.env.EMAIL || process.env.EMAIL_USER,
  },
  stripe: {
    stripe_secret_key: process.env.STRIPE_SECRET_KEY,
    stripe_publishable_key: process.env.STRIPE_PUBLISHABLE_KEY,
    stripe_client_id: process.env.STRIPE_CLIENT_ID,
    stripe_webhook_secret: process.env.STRIPE_WEBHOOK_SECRET,
  },
  paypal: {
    client_id: process.env.PAYPEL_CLIENT_ID,
    client_secret: process.env.PAYPAL_CLIENT_SECRET,
    mode: process.env.PAYPAL_MODE,
  },
  sendGrid: {
    api_key: process.env.SENDGRID_API_KEY,
    email_from: process.env.SENDGRID_EMAIL,
  },
  aws: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
    region: process.env.AWS_REGION,
    bucketName: process.env.AWS_BUCKET_NAME,
    endpoint: process.env.AWS_ENDPOINT,
  },
  password: {
    password_salt: process.env.PASSWORD_SALT,
  },
};
