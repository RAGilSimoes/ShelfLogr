import type { Request, Response, NextFunction } from 'express';
import { verifyToken } from '../services/jwt.service.js';

import { pool } from '../db.js';

export const verifyAuthorization = (ignoreExpiration: boolean) => {
  return async (req: Request, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Invalid Token.' });
    }

    const token = authHeader.split(' ')[1]!;

    const verifyOptions = {
      ignoreExpiration,
    };

    const verifiedToken: any = verifyToken(token, verifyOptions);

    if (verifiedToken == null) {
      return res.status(401).json({ error: 'Invalid Token.' });
    }

    try {
      const { rows: userRows } = await pool.query(
        'SELECT 1 FROM "user" WHERE id = $1',
        [verifiedToken.id],
      );

      if (userRows.length === 0) {
        return res.status(404).json({ error: 'User not found.' });
      }
    } catch (error) {
      return res.status(500).json({ error: 'Error verifying user.' });
    }

    req.token = verifiedToken;
    next();
  };
};
