import styles from "./CreatorCredit.module.css";

export function CreatorCredit({ href }: { href?: string }) {
  return (
    <a
      href={href}
      className={styles.credit}
      aria-label="App creator: Derek Pethel"
      role={href ? undefined : "link"}
      aria-disabled={href ? undefined : true}
      tabIndex={href ? undefined : 0}
    >
      Created by Derek Pethel
    </a>
  );
}
