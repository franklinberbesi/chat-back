import connect from './db.js'

export async function getChats(id) {
    const db = await connect();
    try {
        // Query to get all chats
        const result = await db.query(`
           SELECT
                u.id as user_id,
                u.user,
                u.isOnline,
                u.url_image,
                u.role,
                u.last_connection,
                c.id AS chat_id,
                c.from_user_id,
                c.to_user_id,
                c.target,
                c.status,
                c.create_at,
                IF(CHAR_LENGTH(m.message) > 10, CONCAT(LEFT(m.message, 10), '...'), m.message) AS last_message,
                m.date AS last_message_date,
                (
                    SELECT COUNT(*)
                    FROM message
                    WHERE to_user_id = ?
                        AND from_user_id = u.id
                        AND is_read = 0
                ) AS unreadCount
                FROM users u
                JOIN chat c ON (
                    (c.from_user_id = u.id AND c.to_user_id   = ?)
                OR (c.to_user_id   = u.id AND c.from_user_id = ?)
                )
                JOIN message m ON m.chat_id = c.id
                WHERE u.id != ?
                AND m.date = (
                    SELECT MAX(date)
                    FROM message
                    WHERE chat_id = c.id
                )
                ORDER BY m.date DESC;`, [id, id, id, id]);
        console.log(result[0])
        return result[0];
    } catch (error) {
        console.error('Error fetching data:', error);
    } finally {
        db.end();
    }
}

//obtener el chat con el que lo recibe to_user
export async function getChatToUser(chatId) {
    const db = await connect();
    try {
        // Query to get all chats
        const [result] = await db.query(`
           SELECT
                u.id as user_id,
                u.user,
                u.isOnline,
                u.url_image,
                u.role,
                u.last_connection,
                c.id AS chat_id,
                c.from_user_id,
                c.to_user_id,
                c.target,
                c.status,
                c.create_at,
                m.message AS last_message,
                m.date AS last_message_date
                FROM users u
                JOIN chat c ON c.to_user_id = u.id
                LEFT JOIN message m ON m.chat_id = c.id
                WHERE c.id = ? LIMIT 1`, [chatId]);

        if (result.length > 0) {
            //user
            const resData = {
                user_id: result[0].user_id,
                user: result[0].user,
                isOnline: result[0].isOnline,
                url_image: result[0].url_image,
                role: result[0].role,
                last_connection: result[0].last_connection,
                //msg
                unreadCount: 0,
                last_message: result[0].last_message ? result[0].last_message : null,
                last_message_date: result[0].last_message_date ? result[0].last_message_date : null,
                //chat
                chat_id: result[0].chat_id,
                from_user_id: result[0].from_user_id,
                to_user_id: result[0].to_user_id,
                target: result[0].target,
                status: result[0].status,
                create_at: result[0].create_at
            }

            return { error: false, data: resData };
        }

        return { error: true, message: 'No chat found' };
    } catch (error) {
        console.error('Error fetching data:', error);
        return { error: true, message: 'Error fetching data' };
    } finally {
        db.end();
    }
}

//obtener el chat con el que lo inició from_user
export async function getChatFromUser(chatId) {
    const db = await connect();
    try {
        // Query to get all chats
        const [result] = await db.query(`
           SELECT
                u.id as user_id,
                u.user,
                u.isOnline,
                u.url_image,
                u.role,
                u.last_connection,
                c.id AS chat_id,
                c.from_user_id,
                c.to_user_id,
                c.target,
                c.status,
                c.create_at,
                m.message AS last_message,
                m.date AS last_message_date
                FROM users u
                JOIN chat c ON c.from_user_id = u.id
                LEFT JOIN message m ON m.chat_id = c.id
                WHERE c.id = ? LIMIT 1`, [chatId]);

        if (result.length > 0) {
            //user
            const resData = {
                user_id: result[0].user_id,
                user: result[0].user,
                isOnline: result[0].isOnline,
                url_image: result[0].url_image,
                role: result[0].role,
                last_connection: result[0].last_connection,
                //msg
                unreadCount: 0,
                last_message: result[0].last_message ? result[0].last_message : null,
                last_message_date: result[0].last_message_date ? result[0].last_message_date : null,
                //chat
                chat_id: result[0].chat_id,
                from_user_id: result[0].from_user_id,
                to_user_id: result[0].to_user_id,
                target: result[0].target,
                status: result[0].status,
                create_at: result[0].create_at
            }

            return { error: false, data: resData };
        }

        return { error: true, message: 'No chat found' };
    } catch (error) {
        console.error('Error fetching data:', error);
        return { error: true, message: 'Error fetching data' };
    } finally {
        db.end();
    }
}


export async function getUsers(id) {
    const db = await connect();
    try {
        // Query to get all users
        const result = await db.query(`SELECT * FROM users WHERE id != ?`, [id]);
        console.log(result[0])
        return result[0];
    } catch (error) {
        console.error('Error fetching data:', error);
    } finally {
        db.end();
    }
}
