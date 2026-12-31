import Link from "next/link";
import styles from "./DancePageShowcase.module.css";

type Props = {
  title: string;
  body: string;
  cta: string;
  /** Placeholder name on the example page ("Your name"). */
  name: string;
  /** A real upcoming event, so the example never shows an old date. */
  event?: { title: string; date: string; place: string } | null;
};

/**
 * Landing page: an example Dance Page that fills in as the visitor scrolls (photo, videos, next event, Book).
 *
 * No JavaScript: the movement is CSS scroll-driven animation in the module next to this file. Browsers without
 * it, and people with reduced motion on, get the finished page as a still, with no extra scrolling.
 * The words inside the phone match the real Dance Page (app/profile/[id]/teacher), which is in English.
 */
export default function DancePageShowcase({ title, body, cta, name, event }: Props) {
  return (
    <section id="dance-page" className={styles.stage}>
      <div className={styles.pin}>
        <div className={styles.copy}>
          <h2 className={styles.title}>{title}</h2>
          <p className={styles.body}>{body}</p>
        </div>

        <div
          className={styles.screen}
          role="img"
          aria-label="Example Dance Page: photo and name, videos, the next event and a Book button"
        >
          <div className={styles.page} aria-hidden="true">
            <p className={styles.url}>conxion.social/u/you/dance</p>

            <div className={styles.head}>
              <div className={`${styles.slot} ${styles.photo}`}>
                {/* eslint-disable-next-line @next/next/no-img-element -- 8 KB, already the right size */}
                <img src="/images/landing/page-photo.jpg" alt="" width={240} height={240} loading="lazy" className={`${styles.fill} ${styles.beatPhoto}`} />
              </div>
              <div className={`${styles.slot} ${styles.who}`}>
                <div className={`${styles.fill} ${styles.whoText} ${styles.beatName}`}>
                  <span className={styles.label}>Teacher</span>
                  <span className={styles.name}>{name}</span>
                </div>
              </div>
            </div>

            <div className={styles.videos}>
              {[1, 2].map((n) => (
                <div key={n} className={`${styles.slot} ${styles.video}`}>
                  <div className={`${styles.fill} ${n === 1 ? styles.beatVideo1 : styles.beatVideo2}`}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- under 20 KB, already the right size */}
                    <img src={`/images/landing/page-video-${n}.jpg`} alt="" width={480} height={360} loading="lazy" />
                    <svg viewBox="0 0 24 24" className={styles.play}>
                      <circle cx="12" cy="12" r="12" fill="rgba(0,0,0,.55)" />
                      <path d="M9.5 7.6v8.8l7-4.4z" fill="#fff" />
                    </svg>
                  </div>
                </div>
              ))}
            </div>

            <div className={`${styles.slot} ${styles.event}`}>
              <div className={`${styles.fill} ${styles.eventText} ${styles.beatEvent}`}>
                <span className={styles.eventDate}>{event?.date ?? "Friday, 21:00"}</span>
                <span className={styles.eventTitle}>{event?.title ?? "Friday social"}</span>
                <span className={styles.eventPlace}>{event?.place ?? "Where to find me next"}</span>
              </div>
            </div>

            <div className={`${styles.slot} ${styles.bar}`}>
              <div className={`${styles.fill} ${styles.barButtons} ${styles.beatBook}`}>
                <span className={styles.book}>Book</span>
                <span className={styles.ask}>Ask</span>
              </div>
            </div>
          </div>
        </div>

        <Link href="/auth" className={styles.cta}>
          {cta}
        </Link>
      </div>
    </section>
  );
}
