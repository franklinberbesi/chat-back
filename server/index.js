import express from 'express';
import logger from 'morgan';
import { config } from '../config.js';
import { Server } from 'socket.io';
import { createServer } from 'node:http';
import { login, logout } from './auth.js';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import jwt from 'jsonwebtoken'
import { getUsers } from './chat.js';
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
    await db.execute('UPDATE users SET isOnline = 0 WHERE id = ?', [userId]);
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
    await db.execute('UPDATE users SET isOnline = 0 WHERE id = ?', [userId]);
    db.end();

    // Avisar al resto
    socket.broadcast.emit('userDisconnected', userId);
  });

  /* ----------------------------------------------------------
  4. Recibir y re-enviar mensaje privado
---------------------------------------------------------- */
  socket.on('private message', async ({ from_user_id, to_user_id, message }) => {
    if (!from_user_id || !to_user_id || !message) return;
    try {
      const db = await connect();

      // 1) Guardar mensaje
      // await db.query(
      //   `INSERT INTO message (message, from_user_id, to_user_id)
      //  VALUES (?, ?, ?)`,
      //   [message, from_user_id, to_user_id]
      // );

      const [result] = await db.query(
        `INSERT INTO message (message, from_user_id, to_user_id)
   VALUES (?, ?, ?)`,
        [message, from_user_id, to_user_id]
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
        targetSocket.emit('private message', newMessage);
      }
    } catch (err) {
      console.error('Error al guardar mensaje:', err);
    }
  });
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


app.get('/users', async (req, res) => {
  const data = await getUsers()
  res.send(data)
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
    SELECT id, message, date, from_user_id, to_user_id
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

server.listen(port, () => {
  console.log(`🚀 Servidor escuchando en el puerto ${port}`);
});