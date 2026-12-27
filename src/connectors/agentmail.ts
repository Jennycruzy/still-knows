// What sending code needs from whoever carries the mail.

export type Mail = { from: string; to: string; subject: string; body: string; picture: { name: string; bytes: Buffer } | null };
export type Sent = { id: string; to: string; body: string };
export type Came = { id: string; from: string; to: string[]; received: number; headers: Record<string, string>; body: string };
export type Mailer = {
  inbox: string; // our own address; each case adds its own plus part
  send(mail: Mail): Promise<{ id: string }>;
  sent(from: string): Promise<Sent[]>;
  came(since: number): Promise<Came[]>; // what others wrote to us, and never our own mail
};

// The mail was turned away before it was taken, so trying again cannot send it twice. Any other error leaves us unsure.
export class NotTaken extends Error {}
