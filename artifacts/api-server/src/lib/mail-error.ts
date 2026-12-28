/** Something the person should know. They read this message as it is. */
export class MailError extends Error {
  constructor(
    public status: number,
    message: string,
    /** The page where they can put it right. */
    public fix?: { text: string; href: string },
  ) {
    super(message);
  }
}
