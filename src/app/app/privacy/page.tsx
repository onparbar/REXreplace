import type { Metadata } from "next";
import styles from "./privacy.module.css";

export const metadata: Metadata = {
  title: "On Par for iPhone — Privacy Policy",
  description: "How On Par Entertainment handles information in its iPhone app and staff workspace.",
  alternates: { canonical: "/app/privacy" },
};

export default function AppPrivacyPage() {
  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <a href="https://onparbar.com/" className={styles.brand}>On Par Entertainment</a>
        <a href="mailto:info@onparbar.com">Contact support</a>
      </header>

      <article className={styles.policy}>
        <p className={styles.eyebrow}>ON PAR FOR IPHONE</p>
        <h1>Privacy policy</h1>
        <p className={styles.updated}>Effective November 13, 2026</p>
        <p>
          On Par Entertainment LLC operates the On Par iPhone app and staff workspace.
          This policy explains information handled when you use the app, its embedded
          staff tools, and its room-cleaning notifications. Staff access is limited by
          each tool’s existing employee sign-in and permissions. Guest loyalty and
          phone pour passes are not available in this version.
        </p>

        <section>
          <h2>Information used by the app and staff tools</h2>
          <ul>
            <li><strong>Employee account information:</strong> your employee identifier, name, department or role, sign-in information, and the session data needed to authenticate you and apply your permissions.</li>
            <li><strong>Work records:</strong> checklist and cleaning completion, room operations, facility issue descriptions and photos you submit, training answers and progress, event information, and other content you enter in staff tools. Actions may be attributed to your employee account.</li>
            <li><strong>Room and booking information:</strong> room schedules, reservations and contact details made available to authorized staff, room-session status, payment status, amounts, transaction references, and payment methods recorded in imported reservation history, cleaning events, and the staff actions needed to operate those services.</li>
            <li><strong>Notification registration:</strong> an Apple push device token, app environment, employee name, a protected reference to the booking sign-in session, and registration/expiry timestamps.</li>
            <li><strong>Service and security information:</strong> connection information and operational records used by the hosting and service providers to deliver pages, diagnose errors, prevent misuse, and keep services available.</li>
          </ul>
          <p>
            The native iPhone app does not contain advertising or analytics SDKs.
            Staff tools run as websites inside the app and can use their own session
            cookies or browser storage. The app does not copy your employee PIN or
            staff-session cookies into a separate native account store.
          </p>
        </section>

        <section>
          <h2>How information is used</h2>
          <p>
            Information is used to verify staff access, display the tools available to
            your role, operate rooms and bookings, record completed work, manage issue
            reports and training, deliver requested cleaning alerts, provide support,
            and maintain service security. Submitting a report, checklist, room action,
            or training response can create a work record visible to authorized staff
            or managers.
          </p>
        </section>

        <section>
          <h2>Photos, videos, and device permissions</h2>
          <p>
            Staff tools let you take or choose photos for checklist proof and facility
            reports, and record or choose videos for checklist references and training
            materials. The photos and videos you select are uploaded when you attach
            them to those work records. If you choose to record a video with sound,
            the microphone captures that sound with the video. The app requests camera
            or microphone permission when needed, and the system media picker lets
            you choose which photos or videos to share. Access to your entire photo
            library is not required to browse the staff workspace. You can manage
            camera, microphone, photo, and notification permissions in iPhone Settings.
          </p>
        </section>

        <section>
          <h2>Cleaning notifications</h2>
          <p>
            Notifications are optional. After you sign in to Rooms &amp; alerts and
            enable alerts, the booking service associates the Apple device token with
            that staff session. Apple Push Notification service delivers the alert.
            Cleaning messages contain a room name, a cleaning status message, and a
            destination that opens the room dashboard. They do not include guest
            names, guest contact details, payment details, or sign-in credentials.
          </p>
          <p>
            Booking staff sessions and their notification bindings expire after up to
            seven days. Expired bindings are removed during scheduled maintenance;
            signing out of the booking staff session revokes its notification binding.
            Removed staff accounts and invalid device tokens are also removed from
            delivery. Apple may briefly queue an accepted alert for a device that is
            offline; cleaning alerts are set to expire after five minutes. Turning
            notifications off in iPhone Settings stops their display, while server
            registration records remain subject to session expiry and maintenance.
          </p>
        </section>

        <section>
          <h2>Service providers and linked websites</h2>
          <p>
            Services used to operate the app and its tools include Apple for push
            delivery; Cloudflare and Vercel for hosting; Supabase for application data;
            7shifts for employee information used by connected staff tools; and Singa
            for karaoke room integration. Booking email and text communications may
            be processed through Resend and Twilio. Individual staff tools and training or form
            links may use additional hosting, video, or form providers. Information
            needed for the selected function is handled by that service.
          </p>
          <p>
            If you follow a booking or payment link, the booking service and GoTab or
            its payment providers handle that flow. Payment-card entry is handled by
            the payment provider’s pages. External websites opened in your browser
            have their own privacy practices; review their policies before providing
            information.
          </p>
        </section>

        <section>
          <h2>Retention and your choices</h2>
          <p>
            Work, booking, support, and security records can be retained for operational
            needs, recordkeeping, dispute handling, and applicable legal obligations.
            Those records do not all have the seven-day notification-session lifetime.
            Closing the app or signing out does not delete submitted work records.
          </p>
          <p>
            You can sign out of staff tools, turn off device permissions, and contact
            On Par to request access, correction, deletion, or help with your information.
            We may need to verify your identity and retain records that are required
            for legitimate operational or legal purposes. Do not send your employee
            PIN, password, or payment-card number with a request.
          </p>
        </section>

        <section>
          <h2>Contact and updates</h2>
          <p>
            For privacy requests or app support, email{" "}
            <a href="mailto:info@onparbar.com">info@onparbar.com</a> or use the{" "}
            <a href="https://onparbar.com/contact/">On Par contact page</a>.
            This policy may change as the app’s available features or services change;
            the current effective date appears above.
          </p>
        </section>
      </article>

      <footer className={styles.footer}>On Par Entertainment LLC</footer>
    </main>
  );
}
