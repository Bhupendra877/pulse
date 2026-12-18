declare global {
  namespace Express {
    interface Request {
      requestId: string;
      /** Set by the `authenticate` middleware. Never read identity from req.body. */
      user?: { id: string };
    }
  }
}

export {};
