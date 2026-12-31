import express from 'express';
import type { Request, Response } from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import bcrypt from 'bcrypt';
import rateLimit from 'express-rate-limit';
import crypto from 'node:crypto';

import dns from 'node:dns';

import { pool } from './db.js';

import { generateToken } from './services/jwt.service.js';

import { verifyAuthorization } from './middlewares/auth.middleware.js';
import type { bookInfo } from '@shelflogr/shared';
import {
  fetchNYTTrendingBooks,
  fetchEntireBookInfo,
  fetchGoogleTrendingBooks,
  addBookToDB,
} from './utils/bookInfo.js';
import {
  formatGoogleBook,
  formatOpenLibraryBook,
  formatOpenLibrarySearchBook,
} from './utils/book.mapper.js';

import {
  validateEmail,
  validatePassword,
  validateUserName,
  validateInputSubject,
  validateInputText,
  validateShelfName,
  validateCode,
  validateBookReview,
} from '@shelflogr/shared';

import { sendEmail } from './services/mailer.service.js';

dotenv.config({ path: process.env.NODE_ENV === 'test' ? '.env.test' : '.env' });

dns.setDefaultResultOrder('ipv4first');

// const authLimiter = rateLimit({
//   windowMs: 1 * 60 * 1000,
//   max: 10000,
// });

const app = express();
const PORT = process.env.PORT || 3000;
const saltRounds = 10;

// Middlewares
app.use(cors());
app.use(express.json());

// Rota de teste
app.get('/', async (req: Request, res: Response) => {
  try {
    const { rows } = await pool.query('SELECT version()');
    if (rows && rows.length > 0)
      return res.status(200).json({ version: rows[0].version });
  } catch (error) {
    console.error('Database query failed:', error);
    return res
      .status(500)
      .json({ error: 'Failed to connect to the database.' });
  }
});

app.get(
  '/api/refresh-token',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id, email, name } = req.token;

      const newToken = generateToken(id, email, name);

      return res.status(200).json({ message: 'Success', token: newToken });
    } catch (error) {
      console.error('Error refreshing token: ', error);
      return res.status(500).json({ error: 'Internal Server Error.' });
    }
  },
);

app.post('/api/login', async (req: Request, res: Response) => {
  try {
    const { email, password } = req.body;

    const isValidEmail = validateEmail(email);
    const isValidPassword = validatePassword(password);

    if (isValidEmail && isValidPassword) {
      const { rows } = await pool.query(
        'SELECT * FROM "user" WHERE email = $1',
        [email],
      );

      if (rows.length === 0) {
        return res.status(401).json({ error: 'Incorrect Email or Password.' });
      }

      const user = rows[0];

      const deleteResetCodeQuery = 'DELETE FROM user_code WHERE user_id=$1;';

      await pool.query(deleteResetCodeQuery, [user.id]);

      const dbPassword = user.password;

      const isPasswordValid = await bcrypt.compare(password, dbPassword);

      if (!isPasswordValid) {
        return res.status(401).json({ error: 'Incorrect Email or Password.' });
      }

      delete user.password;

      const token = generateToken(user.id, user.email, user.name);

      return res.status(200).json({ message: 'Success', token });
    } else {
      return res.status(400).json({ error: 'Invalid credentials.' });
    }
  } catch (error) {
    return res.status(500).json({ error: 'Internal error processing login.' });
  }
});

app.post('/api/register', async (req: Request, res: Response) => {
  try {
    const { email, username, password } = req.body;

    const isValidEmail = validateEmail(email);
    const isValidPassword = validatePassword(password);
    const isValidUsername = validateUserName(username);

    if (isValidEmail && isValidPassword && isValidUsername) {
      const client = await pool.connect();

      try {
        await client.query('BEGIN');

        const encryptedPassword = await bcrypt.hash(password, saltRounds);
        const { rows: insertResult } = await client.query(
          'INSERT INTO "user"(name, email, password) VALUES ($1, $2, $3) RETURNING id',
          [username, email, encryptedPassword],
        );

        const userID = insertResult[0]!.id;

        const token = generateToken(userID, email, username);

        const createDefaultTablesQuery =
          "INSERT INTO user_shelf(user_id, name, is_system) VALUES ($1,'reading',true),($1,'wish',true),($1,'completed',true)";

        await client.query(createDefaultTablesQuery, [userID]);

        await client.query('COMMIT');

        return res.status(201).json({ message: 'Success', token });
      } catch (error: any) {
        const errorCode = error.code;
        console.error(error);

        await client.query('ROLLBACK').catch(() => {});

        if (errorCode === '23505') {
          return res
            .status(409)
            .json({ error: 'Username or email already in use.' });
        } else {
          return res
            .status(500)
            .json({ error: 'Internal error processing registration.' });
        }
      } finally {
        client.release();
      }
    } else {
      return res.status(400).json({ error: 'Invalid credentials.' });
    }
  } catch (error) {
    console.error(error);
    return res
      .status(500)
      .json({ error: 'Internal error processing registration.' });
  }
});

app.post(
  '/api/support',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id, email } = req.token;

      const isValidEmail = validateEmail(email);

      if (isValidEmail) {
        const { type, subject, text } = req.body;

        const isValidSubject = validateInputSubject(subject);
        const isValidText = validateInputText(text);

        if (isValidSubject && isValidText) {
          const colors: Record<string, number> = {
            bug: 0xeb445a,
            feature: 0x3880ff,
            question: 0xffb800,
          };

          const discordPayload = {
            embeds: [
              {
                title: `[${type.toUpperCase()}] ${subject}`,
                description: text,
                color: colors[type] || 0x3880ff,
                fields: [
                  {
                    name: 'From',
                    value: `${email} (ID: ${id})`,
                    inline: true,
                  },
                  {
                    name: 'Category',
                    value: type.charAt(0).toUpperCase() + type.slice(1),
                    inline: true,
                  },
                ],
                timestamp: new Date().toISOString(),
                footer: {
                  text: 'ShelfLogr Support System',
                },
              },
            ],
          };

          const response = await fetch(`${process.env.DISCORD_BOT_WEBHOOK}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(discordPayload),
          });

          if (!response.ok) {
            throw new Error('Failed to send Discord webhook');
          }

          return res
            .status(200)
            .json({ message: 'Message sent successfully.' });
        } else {
          return res.status(400).json({ error: 'Invalid input.' });
        }
      } else {
        return res.status(400).json({ error: 'Invalid credentials.' });
      }
    } catch (error) {
      console.log(error);
      return res.status(500).json({ error: 'Error sending message.' });
    }
  },
);

app.delete(
  '/api/user/delete-account',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;

      const deleteUserQuery = 'DELETE FROM "user" WHERE id=$1 RETURNING id';

      const { rows } = await pool.query(deleteUserQuery, [id]);

      if (rows && rows.length > 0) {
        return res
          .status(200)
          .json({ message: 'Account deleted successfully.' });
      } else {
        return res.status(404).json({ error: 'User not found.' });
      }
    } catch (error) {
      console.log(error);
      return res.status(500).json({ error: 'Error deleting account.' });
    }
  },
);

app.get(
  '/api/user/shelves-names',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;

      const getBookShelvesNamesQuery =
        'SELECT ul.id, ul.name, ul.is_system, COUNT(lb.book_id)::int as quantity FROM "user_shelf" ul LEFT JOIN "shelf_books" lb ON ul.id = lb.shelf_id WHERE ul.user_id=$1 GROUP BY ul.id, ul.is_system ORDER BY ul.is_system DESC, ul.name ASC;';

      const { rows: shelves } = await pool.query(getBookShelvesNamesQuery, [
        id,
      ]);

      if (shelves && shelves.length >= 3) {
        return res.status(200).json({ shelves });
      } else {
        return res.status(404).json({ error: 'User not found.' });
      }
    } catch (error) {
      console.log(error);
      return res.status(500).json({ error: "Couldn't get user's shelves." });
    }
  },
);

app.get(
  '/api/user/active-shelves',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;

      let shelves: {
        reading: Array<{ book: bookInfo; shelves: Array<string> }>;
        wish: Array<{ book: bookInfo; shelves: Array<string> }>;
      } = {
        reading: [],
        wish: [],
      };

      const defaultShelves = ['reading', 'wish', 'completed'];

      const getBookShelves = `SELECT ul.name as "shelfName",
            b.*, 
            COALESCE((ARRAY_AGG(c.name) FILTER (WHERE bc.main = true))[1], '') as "mainCategory",
            COALESCE(ARRAY_AGG(c.name) FILTER (WHERE bc.main = false), '{}') as categories,
            (SELECT COALESCE(ARRAY_AGG(json_build_object(
          'id', all_ul.id,
          'name', all_ul.name
        ) ), '{}') FROM shelf_books all_lb JOIN user_shelf all_ul ON all_ul.id = all_lb.shelf_id WHERE all_lb.book_id = b.id AND all_ul.user_id = $1) AS shelves
            FROM "shelf_books" lb 
            JOIN user_shelf ul ON ul.id = lb.shelf_id
            JOIN book b ON b.id = lb.book_id
            LEFT JOIN book_category bc ON b.id = bc.book_id
            LEFT JOIN categories c ON bc.category_id = c.id
            WHERE ul.user_id=$1 AND ul.name = ANY($2)
            GROUP BY b.id, ul.name;`;

      await pool
        .query(getBookShelves, [id, defaultShelves.slice(0, 2)])
        .then((result: any) =>
          result.rows.forEach((index: any) => {
            const shelfName = index.shelfName;
            const bookShelves = index.shelves;
            delete index.shelfName;
            delete index.shelves;

            if (shelfName === 'reading') {
              shelves.reading.push({ book: index, shelves: bookShelves });
            } else if (shelfName === 'wish') {
              shelves.wish.push({ book: index, shelves: bookShelves });
            }
          }),
        );

      const getTopCategoryQuery = `
            SELECT c.name as "topCategory"
            FROM shelf_books lb
            JOIN user_shelf ul ON ul.id=lb.shelf_id
            JOIN book_category bc ON lb.book_id = bc.book_id
            JOIN categories c ON bc.category_id = c.id
            JOIN user_reviews ur ON ur.book_id = lb.book_id
            WHERE ur.user_id = $1
              AND bc.main = true
              AND ur.liked = true
              AND ul.user_id = $1
              AND ul.name = 'completed'
            GROUP BY c.name
            ORDER BY COUNT(c.name) DESC
            LIMIT 1;
          `;

      let category = null;

      let { rows: topCategoryRow } = await pool.query(getTopCategoryQuery, [
        id,
      ]);

      if (topCategoryRow.length > 0) category = topCategoryRow[0].topCategory;

      res.status(200).json({ shelves, category });
    } catch (error) {
      console.error('Database query failed: ', error);
      res
        .status(500)
        .json({ error: 'Error getting active book recommendations.' });
    }
  },
);

app.get(
  '/api/user/shelf/:id',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;
      const shelfID: string = req.params.id as string;

      const getBooksQuery = `SELECT 
        b.*, 
        COALESCE((ARRAY_AGG(c.name) FILTER (WHERE bc.main = true))[1], '') as "mainCategory",
        COALESCE(ARRAY_AGG(c.name) FILTER (WHERE bc.main = false), '{}') as categories,
        (SELECT COALESCE(ARRAY_AGG(all_ul.name), '{}') FROM shelf_books all_lb JOIN user_shelf all_ul ON all_ul.id = all_lb.shelf_id WHERE all_lb.book_id = b.id AND all_ul.user_id = $2) AS "bookShelves",
        (SELECT all_ul.name FROM shelf_books all_lb JOIN user_shelf all_ul ON all_ul.id = all_lb.shelf_id WHERE all_lb.book_id = b.id AND all_ul.user_id = $2 AND all_ul.is_system = true LIMIT 1) AS "shelf"
    FROM "book" b
    LEFT JOIN book_category bc ON b.id = bc.book_id
    LEFT JOIN categories c ON bc.category_id = c.id
    LEFT JOIN shelf_books lb ON b.id = lb.book_id
    LEFT JOIN user_shelf ul ON ul.id = lb.shelf_id
    WHERE lb.shelf_id = $1 AND ul.user_id = $2
    GROUP BY b.id;`;

      const { rows } = await pool.query(getBooksQuery, [shelfID, id]);

      if (rows) {
        return res.status(200).json({ books: rows });
      }
    } catch (error) {
      console.log(error);
      return res
        .status(500)
        .json({ error: 'Error getting the books from this shelf.' });
    }
  },
);

app.get(
  '/api/user/profile',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;

      const profileInfoQuery =
        'SELECT name, email, updated_at, created_at, (SELECT COUNT(*)::int FROM "user_reviews" WHERE user_id=$1) as number_reviews FROM "user" WHERE id=$1;';

      const { rows } = await pool.query(profileInfoQuery, [id]);

      if (rows.length > 0) {
        return res.status(200).json({ info: rows[0] });
      } else {
        return res.status(404).json({ error: 'User not found.' });
      }
    } catch (error) {
      console.error('Database query failed: ', error);
      return res
        .status(500)
        .json({ error: 'Error getting profile information.' });
    }
  },
);

app.patch(
  '/api/user/edit-profile',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;

      const { email, username } = req.body;

      const updateProfileQuery =
        'UPDATE "user" SET name=$1, email=$2, updated_at=CURRENT_TIMESTAMP WHERE id=$3 RETURNING id;';

      const { rows } = await pool.query(updateProfileQuery, [
        username,
        email,
        id,
      ]);

      if (rows.length > 0) {
        const newToken = generateToken(id, email, username);
        return res
          .status(200)
          .json({ token: newToken, message: 'Profile updated successfully.' });
      } else {
        return res.status(404).json({ error: 'User not found.' });
      }
    } catch (error: any) {
      const errorCode = error.code;
      console.error(error);

      if (errorCode === '23505') {
        const detail: string = error.detail;
        const local = detail.includes('name');

        const message = local
          ? 'Username already in use.'
          : 'Email already in use.';
        return res.status(409).json({ error: message });
      } else {
        return res.status(500).json({ error: 'Error editing profile.' });
      }
    }
  },
);

app.patch(
  '/api/user/edit-shelf',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;

      const { name, shelfID } = req.body;

      const isValidShelfName = validateShelfName(name);

      if (isValidShelfName) {
        const updateShelfNameQuery =
          'UPDATE "user_shelf" SET name=$1 WHERE id=$2 AND user_id=$3 RETURNING id;';

        const { rows } = await pool.query(updateShelfNameQuery, [
          name,
          shelfID,
          id,
        ]);

        if (rows.length > 0) {
          return res
            .status(200)
            .json({ message: 'Shelf updated successfully.' });
        } else {
          return res.status(404).json({ error: 'Shelf not found.' });
        }
      } else {
        return res.status(400).json({ error: 'Invalid shelf name.' });
      }
    } catch (error: any) {
      const errorCode = error.code;
      console.error(error);

      if (errorCode === '23505') {
        return res
          .status(409)
          .json({ error: 'A shelf with that name already exists.' });
      } else {
        return res.status(500).json({ error: 'Error updating shelf.' });
      }
    }
  },
);

app.post(
  '/api/user/create-shelf',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;

      const { name } = req.body;

      const isValidShelfName = validateShelfName(name);

      if (isValidShelfName) {
        const insertShelfQuery =
          'INSERT INTO "user_shelf"(user_id, name, is_system, added_at) VALUES ($1, $2, false, CURRENT_TIMESTAMP) RETURNING id;';

        const { rows } = await pool.query(insertShelfQuery, [id, name]);

        if (rows.length > 0) {
          return res.status(200).json({
            shelfID: rows[0].id,
            message: 'Shelf created successfully.',
          });
        }
      } else {
        return res.status(400).json({ error: 'Invalid shelf name.' });
      }
    } catch (error: any) {
      const errorCode = error.code;
      console.error(error);

      if (errorCode === '23505') {
        return res
          .status(409)
          .json({ error: 'A shelf with that name already exists.' });
      } else {
        return res.status(500).json({ error: 'Error creating shelf.' });
      }
    }
  },
);

app.delete(
  '/api/user/delete-shelf/:id',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;

      const shelfID: string = req.params.id as string;

      const deleteShelfQuery =
        'DELETE FROM "user_shelf" WHERE id=$1 AND user_id=$2 AND is_system=false RETURNING id;';

      const { rows } = await pool.query(deleteShelfQuery, [shelfID, id]);

      if (rows.length > 0) {
        return res.status(200).json({ message: 'Shelf deleted successfully.' });
      } else {
        return res.status(404).json({ error: 'Shelf not found.' });
      }
    } catch (error: any) {
      console.error(error);
      return res.status(500).json({ error: 'Error deleting shelf.' });
    }
  },
);

app.patch(
  '/api/user/edit-password',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;

      const { oldPassword, password } = req.body;

      const isValidOldPassword = validatePassword(oldPassword);
      const isValidPassword = validatePassword(password);

      if (isValidOldPassword && isValidPassword) {
        const getProfilePasswordQuery =
          'SELECT password FROM "user" WHERE id=$1;';

        const { rows: oldPasswordResults } = await pool.query(
          getProfilePasswordQuery,
          [id],
        );

        if (oldPasswordResults.length > 0) {
          const oldPasswordMatch = await bcrypt.compare(
            oldPassword,
            oldPasswordResults[0].password,
          );

          if (oldPasswordMatch) {
            const encryptedNewPassword = await bcrypt.hash(
              password,
              saltRounds,
            );

            const updatePasswordQuery =
              'UPDATE "user" SET password=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2 RETURNING id;';

            const { rows: insertPasswordResult } = await pool.query(
              updatePasswordQuery,
              [encryptedNewPassword, id],
            );

            if (insertPasswordResult.length > 0) {
              return res
                .status(200)
                .json({ message: 'Password updated successfully.' });
            }
          } else {
            return res
              .status(400)
              .json({ error: 'Incorrect current password.' });
          }
        } else {
          return res.status(404).json({ error: 'User not found.' });
        }
      } else {
        return res.status(400).json({ error: 'Invalid inputs.' });
      }
    } catch (error) {
      console.log(error);
      return res.status(500).json({ error: 'Error updating password.' });
    }
  },
);

app.get(
  '/api/user/reviews',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;

      const getReviewsQuery = `SELECT rating, review, updated_at, display, created_at, liked, (
        SELECT
        json_build_object(
          'id', b.id,
          'isbn', b.isbn,
          'title', b.title,
          'cover', b.cover,
          'authors', b.authors,
          'publisher', b.publisher,
          'description', b.description,
          'publishedDate', b."publishedDate",
          'pageCount', b."pageCount",
          'language', b.language,
          'added_at', b.added_at,
          'mainCategory', COALESCE((ARRAY_AGG(c.name) FILTER (WHERE bc.main = true))[1], ''),
          'categories', COALESCE(ARRAY_AGG(c.name) FILTER (WHERE bc.main = false), '{}')
        ) 
          FROM "book" b
          LEFT JOIN book_category bc ON b.id = bc.book_id
          LEFT JOIN categories c ON bc.category_id = c.id
          WHERE b.id = ur.book_id
          GROUP BY b.id
    ) as book
    FROM "user_reviews" ur
    WHERE ur.user_id=$1
    ORDER BY ur.updated_at DESC;`;

      const { rows } = await pool.query(getReviewsQuery, [id]);

      if (rows) {
        return res.status(200).json({ reviews: rows });
      }
    } catch (error) {
      console.log(error);
      return res.status(500).json({ error: 'Error getting your reviews.' });
    }
  },
);

app.get(
  '/api/user/last-liked',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;

      const randomLikedQuery = `SELECT 
        b.*, 
        COALESCE((ARRAY_AGG(c.name) FILTER (WHERE bc.main = true))[1], '') as "mainCategory",
        COALESCE(ARRAY_AGG(c.name) FILTER (WHERE bc.main = false), '{}') as categories
    FROM "book" b
    LEFT JOIN book_category bc ON b.id = bc.book_id
    LEFT JOIN categories c ON bc.category_id = c.id
    LEFT JOIN user_reviews ur ON ur.book_id=b.id
    WHERE ur.user_id=$1 AND ur.liked
    GROUP BY b.id
    HAVING COALESCE((ARRAY_AGG(c.name) FILTER (WHERE bc.main = true))[1], '') <> ''
    ORDER BY RANDOM()
    LIMIT 1`;

      const { rows } = await pool.query(randomLikedQuery, [id]);

      if (rows && rows.length > 0) {
        const selectedBook: bookInfo = rows[0];

        const suggestedBooks = await fetchGoogleTrendingBooks(
          selectedBook.mainCategory,
          id,
        );

        return res
          .status(200)
          .json({ title: selectedBook.title, suggestedBooks });
      } else if (rows.length === 0) {
        return res.status(200).json({});
      }
    } catch (error) {
      console.log(error);
      return res.status(500).json({ error: 'Error getting suggested books.' });
    }
  },
);

app.post(
  '/api/user/add-book',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    if (!req.body || !req.body.book) {
      return res.status(400).json({ error: 'Invalid request data.' });
    }

    let bookID: string | undefined = undefined;
    const { id: userID } = req.token;
    const { book, requiredShelf, reviewData, optionalShelves } = req.body;

    try {
      bookID = book.id ? book.id : undefined;

      if (!bookID) {
        bookID = await addBookToDB(book);
      }
    } catch (error) {
      return res.status(500).json({
        error: `Error Adding Book to Database.`,
      });
    }

    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      const deleteRequiredShelfRelation =
        'DELETE FROM shelf_books WHERE shelf_books.book_id=$1 AND shelf_books.shelf_id IN (SELECT id FROM user_shelf WHERE user_shelf.user_id=$2);';

      await client.query(deleteRequiredShelfRelation, [bookID, userID]);

      const requiredShelfID =
        typeof requiredShelf === 'object' ? requiredShelf.id : requiredShelf;

      const insertBookShelf =
        'INSERT INTO shelf_books(shelf_id, book_id) VALUES($1,$2) ON CONFLICT DO NOTHING;';

      await client.query(insertBookShelf, [requiredShelfID, bookID]);

      if (optionalShelves && optionalShelves.length > 0) {
        for (const optionalShelf of optionalShelves) {
          const optId =
            typeof optionalShelf === 'object'
              ? optionalShelf.id
              : optionalShelf;
          await client.query(insertBookShelf, [optId, bookID]);
        }
      }

      const getCategoryID = 'SELECT id FROM categories WHERE name=$1';

      const insertUserCategoryRelation =
        'INSERT INTO "user_category"(user_id, category_id) VALUES($1,$2) ON CONFLICT DO NOTHING';

      if (book.mainCategory) {
        const { rows: mainCategory } = await client.query(getCategoryID, [
          book.mainCategory,
        ]);

        if (mainCategory.length > 0) {
          const mainCategoryID = mainCategory[0].id;
          await client.query(insertUserCategoryRelation, [
            userID,
            mainCategoryID,
          ]);
        }
      }

      if (book.categories && book.categories.length !== 0) {
        for (const category of book.categories) {
          const { rows: categoryResponse } = await client.query(getCategoryID, [
            category,
          ]);

          if (categoryResponse.length > 0) {
            const categoryID = categoryResponse[0].id;
            await client.query(insertUserCategoryRelation, [
              userID,
              categoryID,
            ]);
          }
        }
      }

      const insertUserReview =
        'INSERT INTO "user_reviews"(user_id, book_id, rating, review, display, liked) VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT (user_id, book_id) DO UPDATE SET rating = EXCLUDED.rating, review = EXCLUDED.review, display = EXCLUDED.display, liked = EXCLUDED.liked, updated_at = CURRENT_TIMESTAMP;';

      if (reviewData) {
        const parsedReviewData: {
          rating: number;
          display: string;
          liked: boolean;
          review: string | null;
        } = reviewData;

        const isValidBookReview = parsedReviewData.review
          ? validateBookReview(parsedReviewData.review)
          : true;

        if (isValidBookReview) {
          const displayInsert =
            parsedReviewData.display === 'public' ? true : false;

          await client.query(insertUserReview, [
            userID,
            bookID,
            parsedReviewData.rating,
            parsedReviewData.review,
            displayInsert,
            parsedReviewData.liked,
          ]);
        } else {
          await client.query('ROLLBACK');
          return res
            .status(400)
            .json({ error: 'Review exceeds maximum allowed size.' });
        }
      } else {
        const deleteUserReview =
          'DELETE FROM user_reviews ur WHERE ur.user_id=$1 AND ur.book_id=$2;';

        await client.query(deleteUserReview, [userID, bookID]);
      }

      await client.query('COMMIT');
      return res.status(200).json({
        message: 'Book added successfully.',
        requiredShelf,
        optionalShelves,
      });
    } catch (error) {
      console.log(error);
      await client.query('ROLLBACK');
      return res.status(500).json({
        error: `Error adding book to shelves.`,
      });
    } finally {
      client.release();
    }
  },
);

app.get(
  '/api/book/info/:isbn',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const isbn: string = req.params.isbn as string;

      const { id } = req.token;
      const result = await fetchEntireBookInfo(isbn, id);

      if (result) {
        return res.status(200).json({ result });
      }
    } catch (error) {
      console.error('Database query failed: ', error);
      return res.status(500).json({ error: 'Error getting book information.' });
    }
  },
);

app.get(
  '/api/book/search/',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;
      const text: string = req.query.text as string;
      const type: string = req.query.type as string;
      const index: string = (req.query.index as string) || '0';

      const query = `subject:"${text}" AND isbn:*`;

      const url: string =
        type === 'Title' || type === 'Author' || type === 'All'
          ? `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(
              text,
            )}&maxResults=40&startIndex=${index}&key=${
              process.env.BOOKS_API_KEY
            }`
          : `https://openlibrary.org/search.json?q=${encodeURIComponent(
              query,
            )}&limit=10&offset=${index}&fields=key,title,author_name,cover_i,isbn,subject,publisher,editions`;

      const responseID = await fetch(url);

      if (!responseID.ok) return res.status(500).json();

      const data = await responseID.json();

      const items: Array<{
        volumeInfo: any;
      }> = data.items || [];

      let filteredItems: Array<any> = [];

      switch (type) {
        case 'Title': {
          filteredItems = items.filter((item) => {
            return item.volumeInfo?.title
              ?.toLowerCase()
              .includes(text.toLowerCase());
          });
          break;
        }

        case 'Author': {
          filteredItems = items.filter((item) => {
            return item.volumeInfo?.authors?.some((author: string) =>
              author.toLowerCase().includes(text.toLowerCase()),
            );
          });
          break;
        }

        case 'Category': {
          filteredItems = data.docs;
          break;
        }

        default: {
          filteredItems = items;
          break;
        }
      }

      let validBooks: Array<{ info: any; isbn: string }> = [];

      for (const item of filteredItems) {
        switch (type) {
          case 'Author':
          case 'Title':
          case 'All': {
            const volumeInfo = item.volumeInfo;
            let isbn = null;

            if (volumeInfo.industryIdentifiers) {
              const isbn13 = volumeInfo.industryIdentifiers.find(
                (id: any) => id.type === 'ISBN_13',
              );
              const isbn10 = volumeInfo.industryIdentifiers.find(
                (id: any) => id.type === 'ISBN_10',
              );

              if (isbn13) isbn = isbn13.identifier;
              else if (isbn10) isbn = isbn10.identifier;
            }

            if (isbn) validBooks.push({ info: volumeInfo, isbn });

            break;
          }

          case 'Category': {
            const authors: Array<string> = item.author_name ?? [];
            const subjects: Array<string> = item.subject ?? [];

            const main = item.editions.docs[0];

            const isbns: Array<string> = main.isbn ?? [];

            const title: string = item.title || '';
            const cover: string = item.cover_i || '';
            const isbn: string =
              isbns.find((isbn) => isbn.length === 13) ?? isbns[0] ?? '';
            const publisher: string = item.publisher?.[0];

            if (
              subjects.length > 0 &&
              authors.length > 0 &&
              title !== '' &&
              cover !== '' &&
              isbn !== '' &&
              publisher !== ''
            ) {
              validBooks.push({
                info: { subjects, authors, title, cover, isbn, publisher },
                isbn,
              });
            }

            break;
          }
        }
      }

      const formattedFilteredBooks = validBooks.map(
        (item: { info: any; isbn: string }) => {
          switch (type) {
            case 'Author':
            case 'Title':
            case 'All': {
              return formatGoogleBook(item.info, item.isbn);
            }

            case 'Category': {
              return formatOpenLibrarySearchBook(item.info, item.isbn);
            }

            default:
              return {
                id: '',
                isbn: '',
                title: '',
                authors: [],
                publisher: '',
                publishedDate: '',
                description: '',
                pageCount: 0,
                mainCategory: '',
                categories: [],
                cover: '',
                language: '',
              };
          }
        },
      );

      const isbns = formattedFilteredBooks.map((b) => b.isbn);

      let finalArrayResults: Array<{
        book: bookInfo;
        shelf: string | null;
        bookShelves: Array<string>;
      }> = [];

      if (isbns.length > 0) {
        const getBooksInfoQuery = `SELECT b.isbn,
        (SELECT COALESCE(ARRAY_AGG(all_ul.name), '{}') FROM shelf_books all_lb JOIN user_shelf all_ul ON all_ul.id = all_lb.shelf_id WHERE all_lb.book_id = b.id AND all_ul.user_id = $1) AS "bookShelves",
        (SELECT all_ul.name FROM shelf_books all_lb JOIN user_shelf all_ul ON all_ul.id = all_lb.shelf_id WHERE all_lb.book_id = b.id AND all_ul.user_id = $1 AND all_ul.is_system = true LIMIT 1) AS "shelf"
        FROM book b
        WHERE b.isbn=ANY($2)
        GROUP BY b.isbn, b.id;`;

        const { rows } = await pool.query(getBooksInfoQuery, [id, isbns]);

        formattedFilteredBooks.forEach((book) => {
          const row:
            | {
                isbn: string;
                bookShelves: Array<string>;
                shelf: string | null;
              }
            | undefined = rows.find(
            (row: {
              isbn: string;
              bookShelves: Array<string>;
              shelf: string | null;
            }) => book.isbn === row.isbn,
          );
          if (row) {
            finalArrayResults.push({
              book,
              bookShelves: row.bookShelves,
              shelf: row.shelf,
            });
          } else {
            finalArrayResults.push({
              book,
              bookShelves: [],
              shelf: null,
            });
          }
        });
      }

      const hasMore =
        type === 'Category'
          ? data.docs.length > 0 &&
            Number(index) + data.docs.length < data.numFound
          : items.length > 0 && Number(index) + items.length < data.totalItems;

      return res.status(200).json({
        results: finalArrayResults,
        nextIndex:
          type === 'Category'
            ? Number(index) + data.docs.length
            : Number(index) + items.length,
        hasMore,
      });
    } catch (error) {
      console.error('Database query failed: ', error);
      return res
        .status(500)
        .json({ error: 'Error getting books from the query.' });
    }
  },
);

app.get(
  '/api/books/trending',
  verifyAuthorization(false),
  async (req: Request, res: Response) => {
    try {
      const { id } = req.token;
      const category = req.query.category;
      const trendingList = req.query.trending;

      let type;
      let trending;

      if (category && typeof category === 'string') {
        type = 'category';

        const trendingBooksInfo: Array<bookInfo> =
          await fetchGoogleTrendingBooks(category, id);

        trending = { type, category, trendingBooksInfo };
      } else {
        type = 'trending';
        const list =
          trendingList && typeof trendingList === 'string'
            ? trendingList
            : 'combined-print-and-e-book-fiction';

        const trendingBooksInfo: Array<bookInfo> = await fetchNYTTrendingBooks(
          id,
          list,
        );
        trending = { type, trendingBooksInfo };
      }

      return res.status(200).json(trending);
    } catch (error) {
      console.error('Database query failed: ', error);
      return res
        .status(500)
        .json({ error: 'Error getting book recommendations.' });
    }
  },
);

app.post('/api/forgot-password', async (req: Request, res: Response) => {
  try {
    const { email } = req.body;

    const isValidEmail = validateEmail(email);

    if (isValidEmail) {
      const getUserIDQuery = 'SELECT id FROM "user" WHERE email=$1;';

      const { rows: userIDResult } = await pool.query(getUserIDQuery, [email]);

      if (userIDResult && userIDResult.length > 0) {
        const userID = userIDResult[0].id;

        const verifyUserBlockedQuery =
          'SELECT * FROM "user_code" WHERE user_id=$1 AND blocked_until IS NOT NULL AND blocked_until > NOW();';

        const { rows: userBlockedResults } = await pool.query(
          verifyUserBlockedQuery,
          [userID],
        );

        if (userBlockedResults && userBlockedResults.length > 0) {
          return res.status(423).json({
            error: 'Too many tries. Try again in a few moments.',
          });
        }

        const verifyUserCodeQuery = `SELECT * FROM "user_code" WHERE user_id=$1 AND created_at > NOW() - INTERVAL '2 minutes';`;

        const { rows: userCodeResults } = await pool.query(
          verifyUserCodeQuery,
          [userID],
        );

        if (userCodeResults && userCodeResults.length > 0) {
          return res.status(429).json({
            error: 'Wait before requesting another code.',
          });
        } else {
          const client = await pool.connect();

          try {
            await client.query('BEGIN');

            const deleteCodeQuery = 'DELETE FROM "user_code" WHERE user_id=$1;';

            const { rows: deletedCodeResults } = await client.query(
              deleteCodeQuery,
              [userID],
            );

            if (deletedCodeResults) {
              const code = String(crypto.randomInt(100000, 1000000));

              const codeHash = await bcrypt.hash(code, saltRounds);

              const insertOTPCodeQuery = `INSERT INTO "user_code"(user_id, code_hash, created_at, expires_at) VALUES($1, $2, NOW(), NOW() + INTERVAL '15 minutes');`;

              const { rows: insertOTPCodeResults } = await client.query(
                insertOTPCodeQuery,
                [userID, codeHash],
              );

              if (insertOTPCodeResults) {
                const result = await sendEmail(email, code);
                if (result) {
                  await client.query('COMMIT');
                  return res.status(200).json({
                    message: 'The code was sent to your email.',
                  });
                } else {
                  await client.query('ROLLBACK');
                  return res.status(503).json({
                    error: 'Error sending email.',
                  });
                }
              }
            }
          } catch (error) {
            console.log(error);
            await client.query('ROLLBACK');
            return res.status(500).json({
              error: `Error creating code.`,
            });
          } finally {
            client.release();
          }
        }
      } else {
        return res
          .status(200)
          .json({ message: 'If the account exists, we sent an email.' });
      }
    } else {
      return res.status(400).json({ error: 'Invalid credentials.' });
    }
  } catch (error) {
    console.log(error);
    return res.status(500).json({ error: 'Error generating OTP code.' });
  }
});

app.post('/api/reset-password', async (req: Request, res: Response) => {
  try {
    const maxTries = 5;
    const { email, code, password } = req.body;

    const isValidEmail = validateEmail(email);
    const isValidPassword = validatePassword(password);
    const isValidCode = validateCode(code);

    if (isValidEmail && isValidPassword && isValidCode) {
      const getUserQuery = 'SELECT * FROM "user" WHERE email=$1;';

      const { rows: userResult } = await pool.query(getUserQuery, [email]);

      if (userResult && userResult.length > 0) {
        const userID = userResult[0].id;
        const username = userResult[0].name;

        const verifyUserBlockedQuery =
          'SELECT * FROM "user_code" WHERE user_id=$1 AND blocked_until IS NOT NULL AND blocked_until > NOW();';

        const { rows: userBlockedResults } = await pool.query(
          verifyUserBlockedQuery,
          [userID],
        );

        if (userBlockedResults && userBlockedResults.length > 0) {
          return res.status(423).json({
            error: 'Too many tries. Try again in a few moments.',
          });
        }

        const getDBCodeQuery =
          'SELECT * FROM user_code WHERE user_id=$1 AND expires_at > NOW();';

        const { rows: dbCodeResults } = await pool.query(getDBCodeQuery, [
          userID,
        ]);

        if (dbCodeResults && dbCodeResults.length > 0) {
          const codeHash = dbCodeResults[0].code_hash;
          const numberTries = dbCodeResults[0].tries;

          if (numberTries >= maxTries) {
            const updateCodeQuery = `UPDATE user_code SET blocked_until=NOW() + INTERVAL '15 minutes', tries=0 WHERE user_id=$1;`;
            await pool.query(updateCodeQuery, [userID]);
            return res
              .status(429)
              .json({ error: 'Too many tries. Try again in a few moments.' });
          } else {
            const validCode = await bcrypt.compare(code, codeHash);

            if (validCode) {
              const encryptedNewPassword = await bcrypt.hash(
                password,
                saltRounds,
              );

              const client = await pool.connect();

              try {
                await client.query('BEGIN');

                const updatePasswordQuery =
                  'UPDATE "user" SET password=$1, updated_at=CURRENT_TIMESTAMP WHERE id=$2 RETURNING id;';

                const { rows: insertPasswordResult } = await client.query(
                  updatePasswordQuery,
                  [encryptedNewPassword, userID],
                );

                if (insertPasswordResult.length > 0) {
                  const deleteResetCodeQuery =
                    'DELETE FROM user_code WHERE user_id=$1;';

                  await client.query(deleteResetCodeQuery, [userID]);

                  await client.query('COMMIT');

                  const token = generateToken(userID, email, username);
                  return res
                    .status(200)
                    .json({ message: 'Password reset successfully.', token });
                }
              } catch (error) {
                console.log(error);
                await client.query('ROLLBACK');
                return res
                  .status(500)
                  .json({ error: 'Error reseting password.' });
              } finally {
                client.release();
              }
            } else {
              const updateNumberTriesQuery =
                'UPDATE user_code SET tries=tries+1 WHERE user_id=$1;';
              await pool.query(updateNumberTriesQuery, [userID]);

              return res
                .status(400)
                .json({ error: 'Code inserted is incorrect.' });
            }
          }
        } else {
          return res
            .status(404)
            .json({ error: 'Code already expired. Request a new code.' });
        }
      } else {
        return res.status(404).json({ error: 'Invalid identification.' });
      }
    } else {
      return res.status(400).json({ error: 'Invalid input.' });
    }
  } catch (error) {
    console.log(error);
    return res.status(500).json({ error: 'Error reseting password.' });
  }
});

export default app;
