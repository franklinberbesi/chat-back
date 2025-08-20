import connect from './db.js';
import jwt from 'jsonwebtoken'
import { config } from '../config.js';

export async function logout(data) {
    const db = await connect();
    try {
        if (!data.id) throw new Error('user id is required');
        // Query to get all users
        const [rows, fields] = await db.execute('SELECT id FROM users WHERE id = ?', [data.id])
        if (rows.length > 0) {
            await db.execute('UPDATE users SET isOnline = 0, last_connection = NOW() WHERE id = ?', [data.id]);
            return { error: false, message: 'Logout success' }
        } else {
            return { error: true, message: 'User not found' }
        }
    } catch (error) {
        console.error('Error logout:', error);
        return { error: true, message: 'Errro' + error.message }
    } finally {
        db.end();
    }
}


export async function login(data) {
    const db = await connect();
    try {
        if (!data.user || !data.password) throw new Error('Missing data, user is required');
        const [rows, fields] = await db.execute('SELECT * FROM users WHERE user = ? AND password = ?', [data.user, data.password]);
        if (rows.length > 0) {
            //jwt
            const user = {
                id: rows[0].id,
                user: rows[0].user,
                role: rows[0].role
            }
            const token = jwt.sign(user, config.secretToken, {
                expiresIn: '1h'
            });

            return { error: false, token, user }
        } else {
            return { error: true, message: 'User not found' }
        }
    } catch (error) {
        console.log(error);
        return { error: true, message: 'Errro' + error.message }
    } finally {
        db.end();
    }
}
