import connect from './db.js'

export async function getUsers() {
    const db = await connect();
    try {
        // Query to get all users
        const [rows, fields] = await db.execute('SELECT * FROM users');
        return rows;
    } catch (error) {
        console.error('Error fetching data:', error);
    } finally {
        db.end();
    }
}