import express from 'express';
import logger from 'morgan';
import { config } from '../config.js';
import { Server } from 'socket.io';
import { createServer } from 'node:http';
import { login, logout } from './auth.js';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken'
import { getUsers, getChats, searchChats, getChatsPagination, getLastMessage, getChatToUser, getChatFromUser } from './chat.js';
import connect from './db.js';

const port = config.port;

const app = express();


// Permitir solo desde tu frontend
app.use(cors({
  origin: 'http://localhost:3000',
  methods: ['GET', 'POST', 'PUT', 'DELETE'],
  credentials: true // si usas cookies o autenticación basada en sesiones
}));

app.use(express.json());
app.use(cookieParser());

const server = createServer(app);
const io = new Server(server, {
  cors: {
    origin: 'http://localhost:3000',
    methods: ['GET', 'POST'],
  },
});

// server.js
io.on('connection', (socket) => {
  console.log('🔌 Conexión establecida:', socket.id);

  /* ----------------------------------------------------------
     1. Usuario se loguea y avisa al servidor
  ---------------------------------------------------------- */
  socket.on('userConnected', async (userId) => {
    console.log(`🟢 Usuario ${userId} se conecta`);

    // Guardamos el id en el socket para usarlo después
    socket.userId = userId;

    const db = await connect();
    await db.execute('UPDATE users SET isOnline = 1 WHERE id = ?', [userId]);
    db.end();

    // Avisar al resto de clientes
    socket.broadcast.emit('userConnected', userId);
  });

  /* ----------------------------------------------------------
     2. Desconexión manual (botón “cerrar sesión”)
  ---------------------------------------------------------- */
  socket.on('disconnectUser', async () => {
    const userId = socket.userId;
    if (!userId) return;

    console.log(`🚪 Usuario ${userId} se desconecta manualmente`);

    const db = await connect();
    await db.execute('UPDATE users SET isOnline = 0, last_connection = NOW() WHERE id = ?', [userId]);
    db.end();

    // Avisar al resto
    socket.broadcast.emit('userDisconnected', userId);

    // Cerrar **solo** este socket
    // socket.disconnect(true);
  });

  /* ----------------------------------------------------------
     3. Desconexión automática (cerró pestaña, refresh, etc.)
  ---------------------------------------------------------- */
  socket.on('disconnect', async () => {
    const userId = socket.userId;
    if (!userId) return;

    console.log(`⚡ Desconexión automática del usuario ${userId}`);

    const db = await connect();
    await db.execute('UPDATE users SET isOnline = 0, last_connection = NOW() WHERE id = ?', [userId]);
    db.end();

    // Avisar al resto
    socket.broadcast.emit('userDisconnected', userId);
  });

  /* ----------------------------------------------------------
4. Crear chat y enviar primer mensaje...
---------------------------------------------------------- */
  socket.on('create chat', async ({ from_user_id, to_user_id, message, target }) => {
    if (!from_user_id || !to_user_id || !message || !target) {
      socket.emit('chat created error', { message: 'Error al crear el chat, faltan datos...' })
      return;
    }
    try {
      let sendNotification = false; //bandera para notificación por correo electrónico

      let chatId = 0
      const db = await connect();
      //verificar si ya existe el chat
      const [resultSelect] = await db.query(
        `SELECT id FROM chat WHERE (from_user_id = ? AND to_user_id = ?) OR (from_user_id = ? AND to_user_id = ?)`,
        [from_user_id, to_user_id, to_user_id, from_user_id]
      );

      if (resultSelect.length === 0) {
        //crear el chat
        if (target === undefined) {
          socket.emit('chat created error', { message: 'Error al crear el chat...' })
          return;
        } //El primer mensaje viene con el target sino no hacemos nada.
        const query = `INSERT INTO chat (from_user_id, to_user_id, target) VALUES (?, ?, ?)`;
        const values = [from_user_id, to_user_id, target];
        const [res] = await db.query(query, values);
        chatId = res.insertId;

        if (chatId > 0) {
          //consultar información necesaria para iniciar chat
          const resDataChat = await getChatToUser(chatId)
          console.log(resDataChat)
          if (resDataChat.error === false) {
            //notificamos que el chat fue creado con exito
            socket.emit('chat created', resDataChat.data)
          } else {
            //TODO: ideal hacer un rollback....
            await db.query('DELETE FROM chat WHERE id = ?', [chatId]);
            socket.emit('chat created error', { message: 'Error al crear el chat' })
            return;
          }
        }

        //verificamos si el usuario está online
        const [resultUser] = await db.query(
          `SELECT isOnline FROM users WHERE id = ?`,
          [to_user_id]
        );
        if (resultUser[0].isOnline === 0) {
          sendNotification = true; //para enviar notificación por correo electrónico
        }
      } else {
        sendNotification = false;
        chatId = resultSelect[0].id //si ya existe obtenemos el id del chat
        console.log('existe el chat')
        const resDataChat = await getChatToUser(chatId)
        console.log(resDataChat)
        if (resDataChat.error === false) {
          //notificamos que el chat fue creado con exito
          socket.emit('chat created', resDataChat.data)
        } else {
          //TODO: ideal hacer un rollback....
          await db.query('DELETE FROM chat WHERE id = ?', [chatId]);
          socket.emit('chat created error', { message: 'Error al crear el chat' })
        }
        return;
      }

      if (chatId == 0) {
        console.log('no existe el chat, id vacío')
        //emitir que el chat existe... 
        socket.emit('chat created error', { message: 'Error al crear el chat...' })
        return;
      }

      const [result] = await db.query(
        `INSERT INTO message (message, chat_id, from_user_id, to_user_id)
        VALUES (?, ?, ?, ?)`,
        [message, chatId, from_user_id, to_user_id]
      );

      const newId = result.insertId;

      const [rows] = await db.query(
        `SELECT * FROM message WHERE id = ?`,
        [newId]
      );

      const newMessage = rows[0];
      db.end();


      // 2) Buscar socket del destinatario
      let targetSocket;
      for (const [, s] of io.sockets.sockets) {
        if (s.userId === to_user_id) {
          targetSocket = s;
          break;
        }
      }

      // 3) Emitir solo si está conectado
      if (targetSocket) {
        console.log('encontrado')
        //enviamos mensaje a la persona
        targetSocket.emit('private message', newMessage);
      }

      if (sendNotification) {
        console.log('enviar notificación por correo electrónico')
      }
    } catch (err) {
      console.error('Error al guardar mensaje:', err);
    }
  });

  /* ----------------------------------------------------------
5. Aceptar chat
---------------------------------------------------------- */
  socket.on('accept chat', async ({ from_user_id, to_user_id, chat_id }) => {
    if (!from_user_id || !to_user_id || !chat_id) return;
    try {
      console.log('ESCUCHANDO ACEPTAR CHAT')
      let chatId = chat_id;
      //verificamos si el chat existe
      const chatFromUser = await getChatFromUser(chatId)
      const chatToUser = await getChatToUser(chatId)

      if (chatFromUser.error === true) {
        socket.emit('chat accepted error', { message: 'Error al aceptar el chat, intente nuevamente...' })
        return;
      }

      if (chatToUser.error === true) {
        socket.emit('chat accepted error', { message: 'Error al aceptar el chat, intente nuevamente....' })
        return;
      }

      //actualizar status del chat a ACTIVE
      const db = await connect();
      await db.query(
        `UPDATE chat SET status = ? WHERE id = ?`,
        ['ACTIVE', chatId]
      );
      db.end();

      if (chatFromUser.data.status && chatFromUser.data.status !== 'ACTIVE') {
        //actualizamos el status del chat
        chatFromUser.data.status = 'ACTIVE'
      }

      if (chatToUser.data.status && chatToUser.data.status !== 'ACTIVE') {
        //actualizamos el status del chat
        chatToUser.data.status = 'ACTIVE'
      }

      console.log('para el que acepta el mensaje: ', chatFromUser)
      socket.emit('chat accepted success', chatFromUser.data)

      // Enviamos notificación al usuario que inició el chat
      // Buscar socket del destinatario
      let targetSocket;
      for (const [, s] of io.sockets.sockets) {
        if (s.userId === from_user_id) {//verificamos si el sockect del que inicio la conversación existe.
          targetSocket = s;
          break;
        }
      }

      // 3) Emitir solo si está conectado
      console.log(chatToUser)
      if (targetSocket) {
        console.log('encontrado')
        console.log('ENVIANDO notificación al usuario que inició el chat')
        targetSocket.emit('chat accepted notification', chatToUser.data);
      } else {
        //TODO: notificar por correo electrónico ....
        console.log('enviar notificación por correo electrónico')
      }

    } catch (err) {
      console.error('Error al guardar mensaje:', err);
    }

  })

  /* ----------------------------------------------------------
  6. Recibir y re-enviar mensaje privado
---------------------------------------------------------- */
  socket.on('private message', async ({ from_user_id, to_user_id, message, chat_id }) => {
    if (!from_user_id || !to_user_id || !message || !chat_id) return;
    try {
      console.log('ESCUCHANDO MENSAJE PRIVADO')
      let chatId = chat_id;
      const db = await connect();
      //verificar si ya existe el chat
      const [resultSelect] = await db.query(
        `SELECT id FROM chat WHERE id = ?`,
        [chat_id]
      );

      if (resultSelect.length === 0) {
        console.log('no existe el chat')
        return; //no existe el chat con ese id
      }

      const [result] = await db.query(
        `INSERT INTO message (message, chat_id, from_user_id, to_user_id)
        VALUES (?, ?, ?, ?)`,
        [message, chatId, from_user_id, to_user_id]
      );

      const newId = result.insertId;

      const [rows] = await db.query(
        `SELECT * FROM message WHERE id = ?`,
        [newId]
      );

      const newMessage = rows[0];
      db.end();

      // 2) Buscar socket del destinatario
      let targetSocket;
      for (const [, s] of io.sockets.sockets) {
        if (s.userId === to_user_id) {
          targetSocket = s;
          break;
        }
      }

      // 3) Emitir solo si está conectado
      if (targetSocket) {
        console.log('encontrado')
        console.log('ENVIANDO MENSAJE')
        targetSocket.emit('private message', newMessage);
      }
    } catch (err) {
      console.error('Error al guardar mensaje:', err);
    }
  });

  /* ----------------------------------------------------------
  7. Actualizar mensajes no vistos a mensajes vistos.
---------------------------------------------------------- */
  socket.on('updateMessagesToReaded', async (data) => {
    try {
      console.log('ESCUCHANDO ACTUALIZAR MENSAJES NO VISTOS A VISTOS', data)
      if (!data.chat_id || !data.from_user_id) return;
      //verificar si existe el chat
      const db = await connect();
      const [resultSelect] = await db.query(
        `SELECT id FROM chat WHERE id = ?`,
        [data.chat_id]
      );

      if (resultSelect.length === 0) return;
      //actualizar mensajes no vistos del emisor a mensajes vistos
      await db.query(
        `UPDATE message SET is_read = 1 WHERE chat_id = ? AND from_user_id = ? AND is_read = 0`,
        [data.chat_id, data.from_user_id]
      );

      //Avisar al emisor que sus mensajes fueron vistos por el receptor
      // 1) Buscar socket del destinatario
      let targetSocket;
      for (const [, s] of io.sockets.sockets) {
        if (s.userId === data.from_user_id) {
          console.log('usuario : ', data.from_user_id)
          targetSocket = s;
          break;
        }
      }

      // 2) Emitir solo si está conectado
      if (targetSocket) {
        console.log('encontrado')
        targetSocket.emit('messages read by recipient', data.chat_id);
      }
      db.end();
    } catch (err) {
      console.error('Error al leer mensajes:', err);
    }
  })
});

app.use(logger('dev'));

app.get('/', (req, res) => {
  res.send('Hello World!');
});

app.post('/login', async (req, res) => {
  const data = await login(req.body)
  if (data.error === false) {
    res.cookie('access_token', data.token, {
      httpOnly: true, //la cookie solo se puede acceder desde el servidor
      secure: process.env.NODE_ENV === 'production',
      maxAge: 1000 * 60 * 60
    })
      .send({ error: false, data: data.user })
  } else {
    res.status(401).json(data)
  }
})

app.get('/verify-session', async (req, res) => {
  // const data = req.body
  const token = req.cookies.access_token
  if (!token) {
    return res.status(403).send({ error: true, message: 'No token' })
  }

  try {
    const data = jwt.verify(token, config.secretToken)
    return res.json(data)
  } catch (error) {
    console.log(error)
    return res.status(403).send({ error: true, message: 'Invalid token' })
  }
})


app.get('/chats', async (req, res) => {
  const token = req.cookies.access_token
  if (!token) {
    console.log('no token')
    return res.status(403).send([])
  }

  try {
    const dataJWT = jwt.verify(token, config.secretToken)
    const data = await getChats(dataJWT.id)
    res.send(data)
  } catch (error) {
    console.log(error)
    return res.status(403).send({ error: true, message: 'Invalid token' })
  }

})

app.get('/users', async (req, res) => {
  const token = req.cookies.access_token
  if (!token) {
    console.log('no token')
    return res.status(403).send([])
  }

  try {
    const dataJWT = jwt.verify(token, config.secretToken)
    const data = await getUsers(dataJWT.id)
    res.send(data)
  } catch (error) {
    console.log(error)
    return res.status(403).send({ error: true, message: 'Invalid token' })
  }

})

app.post('/logout', async (req, res) => {
  const resData = await logout(req.body)
  if (resData.error === false) {
    res.clearCookie('access_token')
    res.send({ error: false, message: 'Logout success' })
  } else {
    res.status(401).json(resData)
  }
});

app.get('/messages', async (req, res) => {
  const me = Number(req.query.me);
  const other = Number(req.query.other);
  const limit = Math.min(Number(req.query.limit) || 20, 100); // max 100
  const cursor = Number(req.query.cursor) || Number.MAX_SAFE_INTEGER;

  if (!me || !other) {
    return res.status(400).json({ error: 'Faltan parámetros' });
  }

  const query = `
    SELECT id, message, date, from_user_id, to_user_id, is_read, chat_id
    FROM message
    WHERE ((from_user_id = ? AND to_user_id = ?)
        OR (from_user_id = ? AND to_user_id = ?))
      AND id < ?
    ORDER BY id DESC
    LIMIT ?
  `;

  const db = await connect();
  const [rows] = await db.execute(query, [me, other, other, me, cursor, limit]);
  db.end();

  res.json(rows.reverse()); // ASC para mostrar
});

app.get('/last_message', async (req, res) => {
  console.log(req.query)
  const chat_id = Number(req.query.chat_id);
  const other = Number(req.query.other);

  if (!chat_id || !other) {
    return res.status(400).json({ error: 'Faltan parámetros' });
  }

  const data = await getLastMessage(chat_id, other)
  console.log(data)
  res.json(data)

});


app.get('/get_paginated_chats', async (req, res) => {
  try {
    const token = req.cookies.access_token
    if (!token) {
      console.log('no token')
      return res.status(403).send([])
    }

    const dataJWT = jwt.verify(token, config.secretToken)

    const userId = dataJWT.id
    const {
      keyword = '',
      target = 'all',
      type_filter = 'all',
      page = 1,
      limit = 20
    } = req.query;

    const offset = (page - 1) * limit;

    // Obtener los chats
    const chats = await searchChats({
      userId,
      keyword,
      target,
      type_filter,
      limit: parseInt(limit),
      offset
    });

    // Obtener información de paginación
    const pagination = await getChatsPagination({
      userId,
      keyword,
      target,
      type_filter,
      limit: parseInt(limit),
      offset
    });

   console.log(chats, pagination)

    res.json({
      chats,
      pagination
    });
  } catch (error) {
    console.error(error);
    res.status(500).json({ error: error.message });
  }
})

server.listen(port, () => {
  console.log(`🚀 Servidor escuchando en el puerto ${port}`);
});