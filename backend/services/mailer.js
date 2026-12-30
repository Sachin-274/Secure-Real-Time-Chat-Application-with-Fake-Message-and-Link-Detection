/**
 * Sends e-mail through SMTP when it is configured (SMTP_HOST in .env).
 * Without SMTP the message is printed in the server console instead, so the
 * reset flow can be tried in development without any mail account.
 */
let transporter; // undefined = not tried yet, null = unavailable

const getTransport = () => {
  if (transporter !== undefined) return transporter;

  transporter = null;

  if (!process.env.SMTP_HOST) return transporter;

  try {
    // eslint-disable-next-line global-require
    const nodemailer = require("nodemailer");

    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: process.env.SMTP_SECURE === "true",
      auth: process.env.SMTP_USER
        ? {
            user: process.env.SMTP_USER,
            pass: process.env.SMTP_PASS
          }
        : undefined
    });
  } catch (error) {
    console.error(
      "SMTP is configured but 'nodemailer' is not installed - run: npm install"
    );
  }

  return transporter;
};

const sendMail = async ({ to, subject, text, html }) => {
  const transport = getTransport();

  if (!transport) {
    console.log(
      "\n================ MAIL (not sent - SMTP is not configured) ================"
    );
    console.log(`To:      ${to}`);
    console.log(`Subject: ${subject}`);
    console.log(text);
    console.log(
      "==========================================================================\n"
    );
    return { delivered: false };
  }

  await transport.sendMail({
    from:
      process.env.MAIL_FROM ||
      process.env.SMTP_USER ||
      "no-reply@chatapp.local",
    to,
    subject,
    text,
    html
  });

  return { delivered: true };
};

module.exports = { sendMail };
