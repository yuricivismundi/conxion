"use client";

import Link from "next/link";
import { useState } from "react";
import type { TonightCity } from "@/lib/events/tonight";
import HeroFilm from "./HeroFilm";
import styles from "./TonightHero.module.css";

type Props = {
  /** The visitor's own city first. Empty: the page shows `intro` instead of the picker. */
  cities: TonightCity[];
  title: string;
  intro: string;
  chooseCity: string;
  allEvents: string;
  cta: string;
  micro: string;
};

/** First screen: a clip of people dancing, one question, and real events in the visitor's city. No account needed. */
export default function TonightHero({ cities, title, intro, chooseCity, allEvents, cta, micro }: Props) {
  const [selected, setSelected] = useState(0);
  const current = cities[selected];

  return (
    <section className={styles.hero} id="hero">
      <HeroFilm />

      <div className={styles.content}>
        <h1 className={styles.title}>{title}</h1>

        {current ? (
          <>
            <div className={styles.cities} role="group" aria-label={chooseCity}>
              {cities.map((item, index) => (
                <button key={`${item.city}-${item.country}`} type="button" aria-pressed={index === selected} onClick={() => setSelected(index)}>
                  {item.city} <span>{item.count}</span>
                </button>
              ))}
            </div>

            <ul className={styles.events} key={selected} aria-live="polite" aria-label={current.city}>
              {current.events.map((event) => (
                <li key={event.id}>
                  <Link href={`/events/${event.id}`}>
                    <span className={styles.when}>
                      <strong>{event.time || event.day}</strong>
                      {event.time ? <span>{event.day}</span> : null}
                    </span>
                    <span className={styles.what}>
                      <strong>{event.title}</strong>
                      <span>{event.venue || current.city}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className={styles.intro}>{intro}</p>
        )}

        <div className={styles.actions}>
          <Link href="/auth" className={styles.join}>
            {cta}
          </Link>
          <Link href="/events" className={styles.all}>
            {allEvents}
          </Link>
        </div>
        <p className={styles.micro}>{micro}</p>
      </div>
    </section>
  );
}
