import request from 'supertest';

import app from './app.js';
import { describe, expect, test, afterAll, beforeAll } from 'vitest';

import { generateToken } from './services/jwt.service.js';
import { pool } from './db.js';

import {
  MAX_BOOK_REVIEW_SIZE,
  MAX_PASSWORD_SIZE,
  MAX_SHELF_NAME_SIZE,
  MIN_PASSWORD_SIZE,
  MIN_SHELF_NAME_SIZE,
  MIN_USERNAME_SIZE,
  type bookInfo,
} from '@shelflogr/shared';

describe('GET /', () => {
  test('GET / route should pass', async () => {
    const response = await request(app).get('/');

    expect(response.statusCode).toBe(200);
  });
});

const testEmail = 'john.doe@gmail.com';
const testPassword = 'johndoee';
const testUsername = 'John Doe';

const mockUserEmail = 'john.doe1@gmail.com';
const mockUserUsername = 'JOHN DOE';
const mockUserPassword = 'johndoe1';

const targetEmail = 'john.doe2@gmail.com';
const targetUsername = 'JOHN DOE 2';

const mockBook: Partial<bookInfo> = {
  isbn: '9780000000001',
  title: 'Mock Book',
  authors: ['John Doe'],
  mainCategory: 'mock',
  categories: ['Mock Book', 'Fiction'],
};

beforeAll(async () => {
  await pool.query('DELETE FROM "user" WHERE email = ANY($1)', [
    [testEmail, mockUserEmail, targetEmail],
  ]);

  await pool.query('DELETE FROM "book" WHERE isbn = $1', [mockBook.isbn]);

  await request(app).post('/api/register').send({
    email: mockUserEmail,
    password: mockUserPassword,
    username: mockUserUsername,
  });
});

let token: string = '';
let tokenSize: number = 0;
const fakeToken = generateToken(
  '00000000-0000-0000-0000-000000000000',
  'john.doe1@gmail.com',
  'John Doe1',
);
let shelfID: string = '';
let readingShelfID: string = '';

describe('POST /api/register', () => {
  test('POST /api/register with valid credentials and new user should pass', async () => {
    const response = await request(app).post('/api/register').send({
      email: testEmail,
      password: testPassword,
      username: testUsername,
    });

    expect(response.statusCode).toBe(201);
    expect(response.body).toHaveProperty('token');
    expect(response.body.message).toBe('Success');
  });

  test('POST /api/register with invalid email but new user should fail', async () => {
    const response = await request(app).post('/api/register').send({
      email: 'johndoe.com',
      password: testPassword,
      username: testUsername,
    });

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Invalid credentials.');
  });

  test('POST /api/register with invalid password but new user should fail', async () => {
    const response = await request(app)
      .post('/api/register')
      .send({
        email: testEmail,
        password: 'p'.repeat(MIN_PASSWORD_SIZE - 1),
        username: testUsername,
      });

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Invalid credentials.');
  });

  test('POST /api/register with invalid username but new user should fail', async () => {
    const response = await request(app)
      .post('/api/register')
      .send({
        email: testEmail,
        password: testPassword,
        username: 'p'.repeat(MIN_USERNAME_SIZE - 1),
      });

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Invalid credentials.');
  });

  test('POST /api/register with valid credentials but existing user should fail', async () => {
    const invalidRegister = await request(app).post('/api/register').send({
      email: testEmail,
      password: testPassword,
      username: testUsername,
    });

    expect(invalidRegister.statusCode).toBe(409);
    expect(invalidRegister.body.error).toBe(
      'Username or email already in use.',
    );
  });
});

describe('POST /api/login', () => {
  test('POST /api/login with valid credentials and existing user should pass', async () => {
    const validLogin = await request(app).post('/api/login').send({
      email: testEmail,
      password: testPassword,
    });

    expect(validLogin.statusCode).toBe(200);
    expect(validLogin.body.message).toBe('Success');
    expect(validLogin.body).toHaveProperty('token');
    token = validLogin.body.token;
    tokenSize = token.length;
  });

  test('POST /api/login with invalid email but existing user should fail', async () => {
    const invalidLogin = await request(app).post('/api/login').send({
      email: 'johndoe.com',
      password: testPassword,
    });

    expect(invalidLogin.statusCode).toBe(400);
    expect(invalidLogin.body.error).toBe('Invalid credentials.');
  });

  test('POST /api/login with invalid password but existing user should fail', async () => {
    const invalidLogin = await request(app)
      .post('/api/login')
      .send({
        email: testEmail,
        password: 'p'.repeat(MIN_PASSWORD_SIZE - 1),
      });

    expect(invalidLogin.statusCode).toBe(400);
    expect(invalidLogin.body.error).toBe('Invalid credentials.');
  });

  test('POST /api/login with wrong password but do not match existing user should fail', async () => {
    const invalidLogin = await request(app)
      .post('/api/login')
      .send({
        email: testEmail,
        password: 'p'.repeat(MIN_PASSWORD_SIZE),
      });

    expect(invalidLogin.statusCode).toBe(401);
    expect(invalidLogin.body.error).toBe('Incorrect Email or Password.');
  });

  test('POST /api/login with wrong non-existing email but do not match existing user should fail', async () => {
    const invalidLogin = await request(app).post('/api/login').send({
      email: 'john.doe2@gmail.com',
      password: testPassword,
    });

    expect(invalidLogin.statusCode).toBe(401);
    expect(invalidLogin.body.error).toBe('Incorrect Email or Password.');
  });
});

describe('GET /api/user/shelves-names', () => {
  test('GET /api/user/shelves-names returns the system default shelves', async () => {
    const response = await request(app)
      .get('/api/user/shelves-names')
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(200);
    expect(response.body).toHaveProperty('shelves');
    const shelves = response.body.shelves;
    const expectedShelvesArraySize = 3;
    expect(shelves.length).toBe(expectedShelvesArraySize);

    const expectedShelvesNames = ['completed', 'reading', 'wish'];

    shelves.forEach(
      (
        shelf: {
          id: string;
          name: string;
          is_system: boolean;
          quantity: number;
        },
        index: number,
      ) => {
        expect(shelf.id).toBeTruthy();
        expect(shelf.name).toBe(expectedShelvesNames[index]);
        expect(shelf.quantity).toBe(0);
        expect(shelf.is_system).toBe(true);

        if (shelf.name === 'reading') readingShelfID = shelf.id;
      },
    );
  });

  test('GET /api/user/shelves-names without token returns error and code 401', async () => {
    const response = await request(app).get('/api/user/shelves-names');

    expect(response.statusCode).toBe(401);
    expect(response.body.error).toBe('Invalid Token.');
  });

  test('GET /api/user/shelves-names with non existing user fails', async () => {
    const response = await request(app)
      .get('/api/user/shelves-names')
      .set('Authorization', `Bearer ${fakeToken}`);

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('User not found.');
  });
});

describe('POST /api/user/create-shelf', () => {
  test('POST /api/user/create-shelf with valid input and new shelf name passes', async () => {
    const response = await request(app)
      .post('/api/user/create-shelf')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'p'.repeat(MIN_SHELF_NAME_SIZE),
      });

    expect(response.statusCode).toBe(200);
    expect(response.body).toHaveProperty('shelfID');
    expect(response.body.message).toBe('Shelf created successfully.');
    shelfID = response.body.shelfID;
  });

  test('POST /api/user/create-shelf with invalid user fails', async () => {
    const response = await request(app)
      .post(`/api/user/create-shelf`)
      .set('Authorization', `Bearer ${fakeToken}`)
      .send({
        name: 'p'.repeat(MIN_SHELF_NAME_SIZE),
      });

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('User not found.');
  });

  test('POST /api/user/create-shelf with valid input and new shelf name without token returns error and code 401', async () => {
    const response = await request(app)
      .post('/api/user/create-shelf')
      .send({ name: 'p'.repeat(MIN_SHELF_NAME_SIZE) });

    expect(response.statusCode).toBe(401);
    expect(response.body.error).toBe('Invalid Token.');
  });

  test('POST /api/user/create-shelf with short shelf name and new shelf name fails', async () => {
    const response = await request(app)
      .post('/api/user/create-shelf')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'p'.repeat(MIN_SHELF_NAME_SIZE - 1),
      });

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Invalid shelf name.');
  });

  test('POST /api/user/create-shelf with big shelf name and new shelf name fails', async () => {
    const response = await request(app)
      .post('/api/user/create-shelf')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'p'.repeat(MAX_SHELF_NAME_SIZE + 1),
      });

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Invalid shelf name.');
  });

  test('POST /api/user/create-shelf with valid input but existing shelf name fails', async () => {
    const response = await request(app)
      .post('/api/user/create-shelf')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'reading',
      });

    expect(response.statusCode).toBe(409);
    expect(response.body.error).toBe('A shelf with that name already exists.');
  });
});

describe('PATCH /api/user/edit-shelf', () => {
  test('PATCH /api/user/edit-shelf with valid input and new name passes', async () => {
    const response = await request(app)
      .patch('/api/user/edit-shelf')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'a'.repeat(MIN_SHELF_NAME_SIZE),
        shelfID,
      });

    expect(response.statusCode).toBe(200);
    expect(response.body.message).toBe('Shelf updated successfully.');
  });

  test('PATCH /api/user/edit-shelf with invalid user fails', async () => {
    const response = await request(app)
      .patch(`/api/user/edit-shelf`)
      .set('Authorization', `Bearer ${fakeToken}`)
      .send({ name: 'a'.repeat(MIN_SHELF_NAME_SIZE), shelfID });

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('User not found.');
  });

  test('PATCH /api/user/edit-shelf with valid input and new shelf name without token returns error and code 401', async () => {
    const response = await request(app)
      .patch('/api/user/edit-shelf')
      .send({ name: 'p'.repeat(MIN_SHELF_NAME_SIZE), shelfID });

    expect(response.statusCode).toBe(401);
    expect(response.body.error).toBe('Invalid Token.');
  });

  test('PATCH /api/user/edit-shelf with short shelf name but new name fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-shelf')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'p'.repeat(MIN_SHELF_NAME_SIZE - 1),
        shelfID,
      });

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Invalid shelf name.');
  });

  test('PATCH /api/user/edit-shelf with big shelf name but new name fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-shelf')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'p'.repeat(MAX_SHELF_NAME_SIZE + 1),
        shelfID,
      });

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Invalid shelf name.');
  });

  test('PATCH /api/user/edit-shelf with valid input but existing shelf name fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-shelf')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'reading',
        shelfID,
      });

    expect(response.statusCode).toBe(409);
    expect(response.body.error).toBe('A shelf with that name already exists.');
  });

  test('PATCH /api/user/edit-shelf with non existing shelf fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-shelf')
      .set('Authorization', `Bearer ${token}`)
      .send({
        name: 'p'.repeat(MIN_SHELF_NAME_SIZE),
        shelfID: '00000000-0000-0000-0000-000000000000',
      });

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('Shelf not found.');
  });
});

describe('GET /api/user/active-shelves', () => {
  test('GET /api/user/active-shelves with valid user passes', async () => {
    const response = await request(app)
      .get('/api/user/active-shelves')
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(200);
    expect(response.body).toHaveProperty('shelves');
    const shelves = response.body.shelves;
    expect(response.body).toHaveProperty('category');
    expect(response.body.category).toBeNull();

    expect(shelves).toHaveProperty('reading');
    expect(shelves.reading).toHaveLength(0);
    expect(shelves).toHaveProperty('wish');
    expect(shelves.wish).toHaveLength(0);
  });

  test('GET /api/user/active-shelves with invalid token fails', async () => {
    const response = await request(app)
      .get('/api/user/active-shelves')
      .set('Authorization', `Bearer ${'p'.repeat(tokenSize)}`);

    expect(response.statusCode).toBe(401);
    expect(response.body.error).toBe('Invalid Token.');
  });

  test('GET /api/user/active-shelves with invalid user fails', async () => {
    const response = await request(app)
      .get(`/api/user/active-shelves`)
      .set('Authorization', `Bearer ${fakeToken}`);

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('User not found.');
  });
});

describe('GET /api/user/shelf/:id', () => {
  test('GET /api/user/shelf/:id with valid user passes', async () => {
    const response = await request(app)
      .get(`/api/user/shelf/${shelfID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(200);
    expect(response.body).toHaveProperty('books');
  });

  test('GET /api/user/shelf/:id with invalid token fails', async () => {
    const response = await request(app)
      .get(`/api/user/shelf/${shelfID}`)
      .set('Authorization', `Bearer ${'p'.repeat(tokenSize)}`);

    expect(response.statusCode).toBe(401);
    expect(response.body.error).toBe('Invalid Token.');
  });

  test('GET /api/user/shelf/:id with invalid user fails', async () => {
    const response = await request(app)
      .get(`/api/user/shelf/${shelfID}`)
      .set('Authorization', `Bearer ${fakeToken}`);

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('User not found.');
  });

  test('GET /api/user/shelf/:id with valid user but invalid shelf gives empty array', async () => {
    const response = await request(app)
      .get(`/api/user/shelf/00000000-0000-0000-0000-000000000000`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(200);
    expect(response.body).toHaveProperty('books');
    const books = response.body.books;
    expect(books).toHaveLength(0);
  });
});

describe('GET /api/user/profile', () => {
  test('GET /api/user/profile with valid user passes', async () => {
    const response = await request(app)
      .get(`/api/user/profile`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(200);
    expect(response.body).toHaveProperty('info');
    const info = response.body.info;
    expect(info).toHaveProperty('name');
    expect(info).toHaveProperty('email');
    expect(info).toHaveProperty('updated_at');
    expect(info).toHaveProperty('created_at');
    expect(info).toHaveProperty('number_reviews');
  });

  test('GET /api/user/profile with invalid user fails', async () => {
    const response = await request(app)
      .get('/api/user/profile')
      .set('Authorization', `Bearer ${fakeToken}`);

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('User not found.');
  });
});

describe('PATCH /api/user/edit-profile', () => {
  test('PATCH /api/user/edit-profile with valid input and new email and username passes', async () => {
    const response = await request(app)
      .patch('/api/user/edit-profile')
      .send({ email: targetEmail, username: targetUsername })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(200);
    expect(response.body).toHaveProperty('token');
    expect(response.body.message).toBe('Profile updated successfully.');
  });

  test('PATCH /api/user/edit-profile with valid input, existing email but new username fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-profile')
      .send({ email: mockUserEmail, username: targetUsername })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(409);
    expect(response.body.error).toBe('Email already in use.');
  });

  test('PATCH /api/user/edit-profile with valid input, new email but existing username fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-profile')
      .send({ email: targetEmail, username: 'JOHN DOE' })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(409);
    expect(response.body.error).toBe('Username already in use.');
  });

  test('PATCH /api/user/edit-profile with valid input but non existing user fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-profile')
      .send({ email: targetEmail, username: targetUsername })
      .set('Authorization', `Bearer ${fakeToken}`);

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('User not found.');
  });
});

describe('PATCH /api/user/edit-password', () => {
  test('PATCH /api/user/edit-password with valid input and existing user passes', async () => {
    const response = await request(app)
      .patch('/api/user/edit-password')
      .send({ oldPassword: testPassword, password: mockUserPassword })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.message).toBe('Password updated successfully.');
  });

  test('PATCH /api/user/edit-password with short old password but existing user fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-password')
      .send({
        oldPassword: 'p'.repeat(MIN_PASSWORD_SIZE - 1),
        password: mockUserPassword,
      })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Invalid inputs.');
  });

  test('PATCH /api/user/edit-password with big old password but existing user fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-password')
      .send({
        oldPassword: 'p'.repeat(MAX_PASSWORD_SIZE + 1),
        password: mockUserPassword,
      })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Invalid inputs.');
  });

  test('PATCH /api/user/edit-password with short new password but existing user fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-password')
      .send({
        oldPassword: testPassword,
        password: 'p'.repeat(MIN_PASSWORD_SIZE - 1),
      })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Invalid inputs.');
  });

  test('PATCH /api/user/edit-password with big new password but existing user fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-password')
      .send({
        oldPassword: testPassword,
        password: 'p'.repeat(MAX_PASSWORD_SIZE + 1),
      })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Invalid inputs.');
  });

  test('PATCH /api/user/edit-password with valid inputs, wrong old password but existing user fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-password')
      .send({
        oldPassword: 'p'.repeat(MIN_PASSWORD_SIZE + 1),
        password: mockUserPassword,
      })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Incorrect current password.');
  });

  test('PATCH /api/user/edit-password with valid input but no existing user fails', async () => {
    const response = await request(app)
      .patch('/api/user/edit-password')
      .send({ oldPassword: testPassword, password: mockUserPassword })
      .set('Authorization', `Bearer ${fakeToken}`);

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('User not found.');
  });
});

describe('POST /api/user/add-book', () => {
  test('POST /api/user/add-book with valid book, valid required shelf, no review, no optional shelf and valid user passes', async () => {
    const response = await request(app)
      .post('/api/user/add-book')
      .send({
        book: mockBook,
        requiredShelf: readingShelfID,
        reviewData: null,
        optionalShelves: [],
      })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.message).toBe('Book added successfully.');
    expect(response.body).toHaveProperty('requiredShelf');
    const requiredShelf = response.body.requiredShelf;
    expect(requiredShelf).toBe(readingShelfID);
    expect(response.body).toHaveProperty('optionalShelves');
    const optionalShelves = response.body.optionalShelves;
    expect(optionalShelves).toHaveLength(0);
  });

  test('POST /api/user/add-book with valid book, valid required shelf, valid review, valid optional shelf and valid user passes', async () => {
    const response = await request(app)
      .post('/api/user/add-book')
      .send({
        book: mockBook,
        requiredShelf: readingShelfID,
        reviewData: {
          rating: 5,
          display: 'private',
          liked: true,
          review: 'p'.repeat(MAX_BOOK_REVIEW_SIZE),
        },
        optionalShelves: [shelfID],
      })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.message).toBe('Book added successfully.');
    expect(response.body).toHaveProperty('requiredShelf');
    const requiredShelf = response.body.requiredShelf;
    expect(requiredShelf).toBe(readingShelfID);
    expect(response.body).toHaveProperty('optionalShelves');
    const optionalShelves = response.body.optionalShelves;
    expect(optionalShelves).toHaveLength(1);
  });

  test('POST /api/user/add-book with valid book, valid required shelf, invalid review, valid optional shelf and valid user fails', async () => {
    const response = await request(app)
      .post('/api/user/add-book')
      .send({
        book: mockBook,
        requiredShelf: readingShelfID,
        reviewData: {
          rating: 5,
          display: 'private',
          liked: true,
          review: 'p'.repeat(MAX_BOOK_REVIEW_SIZE + 1),
        },
        optionalShelves: [shelfID],
      })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Review exceeds maximum allowed size.');
  });

  test('POST /api/user/add-book with no book, valid required shelf, valid review, valid optional shelf and valid user fails', async () => {
    const response = await request(app)
      .post('/api/user/add-book')
      .send({
        book: null,
        requiredShelf: readingShelfID,
        reviewData: {
          rating: 5,
          display: 'private',
          liked: true,
          review: 'p'.repeat(MAX_BOOK_REVIEW_SIZE),
        },
        optionalShelves: [shelfID],
      })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(400);
    expect(response.body.error).toBe('Invalid request data.');
  });

  test('POST /api/user/add-book with book, valid required shelf, valid review, valid optional shelf and no token fails', async () => {
    const response = await request(app)
      .post('/api/user/add-book')
      .send({
        book: mockBook,
        requiredShelf: readingShelfID,
        reviewData: {
          rating: 5,
          display: 'private',
          liked: true,
          review: 'p'.repeat(MAX_BOOK_REVIEW_SIZE),
        },
        optionalShelves: [shelfID],
      });

    expect(response.statusCode).toBe(401);
    expect(response.body.error).toBe('Invalid Token.');
  });

  test('POST /api/user/add-book with book, invalid required shelf, valid review, valid optional shelf and valid user fails', async () => {
    const response = await request(app)
      .post('/api/user/add-book')
      .send({
        book: mockBook,
        requiredShelf: '00000000-0000-0000-0000-000000000000',
        reviewData: {
          rating: 5,
          display: 'private',
          liked: true,
          review: 'p'.repeat(MAX_BOOK_REVIEW_SIZE),
        },
        optionalShelves: [shelfID],
      })
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(500);
    expect(response.body.error).toBe('Error adding book to shelves.');
  });

  test('POST /api/user/add-book with valid book, valid required shelf, no review, no optional shelf but non existing user fails', async () => {
    const response = await request(app)
      .post('/api/user/add-book')
      .send({
        book: mockBook,
        requiredShelf: readingShelfID,
        reviewData: null,
        optionalShelves: [],
      })
      .set('Authorization', `Bearer ${fakeToken}`);

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('User not found.');
  });
});

describe('DELETE /api/user/delete-shelf', () => {
  test('DELETE /api/user/delete-shelf with valid shelf passes', async () => {
    const response = await request(app)
      .delete(`/api/user/delete-shelf/${shelfID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.message).toBe('Shelf deleted successfully.');
  });

  test('DELETE /api/user/delete-shelf with system shelf fails', async () => {
    const response = await request(app)
      .delete(`/api/user/delete-shelf/${readingShelfID}`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('Shelf not found.');
  });

  test('DELETE /api/user/delete-shelf with invalid shelf fails', async () => {
    const response = await request(app)
      .delete(`/api/user/delete-shelf/00000000-0000-0000-0000-000000000000`)
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('Shelf not found.');
  });

  test('DELETE /api/user/delete-shelf with valid shelf but without token returns error and code 401 ', async () => {
    const response = await request(app).delete(
      `/api/user/delete-shelf/${shelfID}`,
    );

    expect(response.statusCode).toBe(401);
    expect(response.body.error).toBe('Invalid Token.');
  });

  test('DELETE /api/user/delete-shelf with non existing user fails', async () => {
    const response = await request(app)
      .delete(`/api/user/delete-shelf/${shelfID}`)
      .set('Authorization', `Bearer ${fakeToken}`);

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('User not found.');
  });
});

describe('DELETE /api/user/delete-account', () => {
  test('DELETE /api/user/delete-account with valid user passes', async () => {
    const response = await request(app)
      .delete('/api/user/delete-account')
      .set('Authorization', `Bearer ${token}`);

    expect(response.statusCode).toBe(200);
    expect(response.body.message).toBe('Account deleted successfully.');
  });

  test('DELETE /api/user/delete-account with invalid token fails', async () => {
    const response = await request(app)
      .delete('/api/user/delete-account')
      .set('Authorization', `Bearer ${'p'.repeat(tokenSize)}`);

    expect(response.statusCode).toBe(401);
    expect(response.body.error).toBe('Invalid Token.');
  });

  test('DELETE /api/user/delete-account with invalid user fails', async () => {
    const response = await request(app)
      .delete(`/api/user/delete-account`)
      .set('Authorization', `Bearer ${fakeToken}`);

    expect(response.statusCode).toBe(404);
    expect(response.body.error).toBe('User not found.');
  });
});

afterAll(async () => {
  await pool.query('DELETE FROM "user" WHERE email = ANY($1)', [
    [testEmail, mockUserEmail, targetEmail],
  ]);

  await pool.query('DELETE FROM "book" WHERE isbn = $1', [mockBook.isbn]);

  await pool.end();
});
