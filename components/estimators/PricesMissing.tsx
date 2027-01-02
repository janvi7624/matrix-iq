import styles from '../calculator.module.css';

/** Shown instead of a calculator whose prices did not arrive: no total, rather than one with ₹0 in it. */
export default function PricesMissing({ active }: { active: boolean }) {
  return active ? <p className={styles.small} role="alert">Prices for this product could not be loaded. Refresh the page.</p> : null;
}
