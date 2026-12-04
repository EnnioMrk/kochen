/**
 * The last name is rezeptor-only. At signup the platform receives the first
 * name, and this browser keeps the pair until the account can save its
 * rezeptor name after the access is granted.
 */
export type SignupName = { firstName: string; lastName: string };

const PREFIX = "rezeptor.signupName:";

function storageKey(email: string): string {
  return `${PREFIX}${email.trim().toLowerCase()}`;
}

function clean(value: unknown): string {
  return typeof value === "string" ? value.trim().slice(0, 60) : "";
}

export function saveSignupName(email: string, firstName: string, lastName: string): void {
  if (!email.trim()) return;
  try {
    localStorage.setItem(
      storageKey(email),
      JSON.stringify({ firstName: clean(firstName), lastName: clean(lastName) }),
    );
  } catch {
    // Private mode may refuse storage. The name screen still asks.
  }
}

export function readSignupName(email: string | null | undefined): SignupName | null {
  if (!email?.trim()) return null;
  try {
    const raw = localStorage.getItem(storageKey(email));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<SignupName> | null;
    const firstName = clean(parsed?.firstName);
    const lastName = clean(parsed?.lastName);
    return firstName && lastName ? { firstName, lastName } : null;
  } catch {
    return null;
  }
}

export function clearSignupName(email: string | null | undefined): void {
  if (!email?.trim()) return;
  try {
    localStorage.removeItem(storageKey(email));
  } catch {
    // Nothing to clear when storage is refused.
  }
}
