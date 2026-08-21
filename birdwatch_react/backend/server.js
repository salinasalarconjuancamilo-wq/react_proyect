import express from 'express';
import cors from 'cors';
import { initializeApp } from 'firebase/app';
import { getFirestore, collection, addDoc, getDocs, query, where, updateDoc, doc } from 'firebase/firestore';
import nodemailer from 'nodemailer';
import crypto from 'crypto';


// ==============================================
// 🔧 FIREBASE
// ==============================================
const firebaseConfig = {
  apiKey: "AIzaSyDum5ddNOSlYfwSRe7M7j7R_7Q46_ACEno",
  authDomain: "birdwatch-30879.firebaseapp.com",
  projectId: "birdwatch-30879",
  storageBucket: "birdwatch-30879.firebasestorage.app",
  messagingSenderId: "302352933411",
  appId: "1:302352933411:web:6bc2baccd6f1e4e0be4796"
};

const appFirebase = initializeApp(firebaseConfig);
const db = getFirestore(appFirebase);


// ==============================================
// 📧 CORREO
// ==============================================
const CORREO_REMITE = "salinasalarconjuancamilo@gmail.com";
const CONTRASEÑA_CORREO = "nmojmsppzifsjuar";

const transportador = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: CORREO_REMITE,
    pass: CONTRASEÑA_CORREO
  }
});


// ==============================================
// ⚙️ CONFIGURACIÓN
// ==============================================
const MAX_INTENTOS = 4;
const TIEMPO_BLOQUEO = 5 * 60 * 1000;
const EXPIRACION_CODIGO = 15 * 60 * 1000;

const estadoIntentos = {};
const codigosRecuperacion = {};


// ==============================================
// 🚀 SERVIDOR
// ==============================================
const app = express();
const PUERTO = 5000;
app.use(cors());
app.use(express.json());


// ==============================================
// 📝 REGISTRO
// ==============================================
app.post('/api/registro', async (req, res) => {
  try {
    const { nombres, documento, contacto, direccion, correo, contraseña } = req.body;
    const qCorreo = query(collection(db, 'usuarios'), where('correo', '==', correo));
    const existeCorreo = await getDocs(qCorreo);
    if (!existeCorreo.empty) return res.json({ mensaje: '❌ Este correo ya está registrado' });

    const qDoc = query(collection(db, 'usuarios'), where('documento', '==', documento));
    const existeDoc = await getDocs(qDoc);
    if (!existeDoc.empty) return res.json({ mensaje: '❌ Este documento ya está registrado' });

    const contraseñaHash = crypto.createHash('sha256').update(contraseña).digest('hex');
    await addDoc(collection(db, 'usuarios'), {
      nombres, documento, contacto, direccion, correo,
      contraseña: contraseñaHash,
      fechaRegistro: new Date().toISOString()
    });
    res.json({ mensaje: '✅ Registro exitoso. Ya puedes iniciar sesión' });
  } catch (error) {
    console.error('❌ ERROR REGISTRO:', error);
    res.json({ mensaje: '❌ Error al registrar' });
  }
});


// ==============================================
// 🔑 INICIO DE SESIÓN
// ==============================================
app.post('/api/login', async (req, res) => {
  try {
    const { correo, contraseña } = req.body;
    const ahora = Date.now();

    if (estadoIntentos[correo]?.bloqueadoHasta && ahora < estadoIntentos[correo].bloqueadoHasta) {
      const restante = Math.ceil((estadoIntentos[correo].bloqueadoHasta - ahora) / 1000);
      const min = Math.floor(restante / 60);
      const seg = restante % 60;
      return res.json({ mensaje: `🚫 Cuenta bloqueada. Intenta en ${min} min ${seg} seg`, bloqueado: true });
    }

    const contraseñaHash = crypto.createHash('sha256').update(contraseña).digest('hex');
    const q = query(collection(db, 'usuarios'), where('correo', '==', correo), where('contraseña', '==', contraseñaHash));
    const consulta = await getDocs(q);

    if (consulta.empty) {
      if (!estadoIntentos[correo]) estadoIntentos[correo] = { intentos: 0, bloqueadoHasta: 0 };
      estadoIntentos[correo].intentos += 1;
      const restantes = MAX_INTENTOS - estadoIntentos[correo].intentos;
      if (estadoIntentos[correo].intentos >= MAX_INTENTOS) {
        estadoIntentos[correo].bloqueadoHasta = ahora + TIEMPO_BLOQUEO;
        estadoIntentos[correo].intentos = 0;
        return res.json({ mensaje: '🚫 Demasiados intentos. Bloqueada 5 minutos', bloqueado: true });
      }
      return res.json({ mensaje: `❌ Correo o contraseña incorrectos. Te quedan ${restantes} intentos` });
    }

    delete estadoIntentos[correo];
    const usuarioDoc = consulta.docs[0];
    const usuario = { id: usuarioDoc.id, ...usuarioDoc.data() };
    delete usuario.contraseña;
    res.json({ mensaje: `Bienvenido, ${usuario.nombres}`, usuario: usuario.nombres, ok: true });
  } catch (error) {
    console.error('❌ ERROR LOGIN:', error);
    res.json({ mensaje: '❌ Error al verificar credenciales' });
  }
});


// ==============================================
// ✅ VERIFICAR SESIÓN
// ==============================================
app.post('/api/verificar-sesion', async (req, res) => {
  try {
    const { correo } = req.body;
    const q = query(collection(db, 'usuarios'), where('correo', '==', correo));
    const consulta = await getDocs(q);
    if (consulta.empty) return res.json({ ok: false });
    const usuarioDoc = consulta.docs[0];
    const usuario = { id: usuarioDoc.id, ...usuarioDoc.data() };
    delete usuario.contraseña;
    res.json({ ok: true, usuario });
  } catch (error) {
    console.error('❌ ERROR SESIÓN:', error);
    res.json({ ok: false });
  }
});


// ==============================================
// 📧 PASO 1 — ENVIAR CÓDIGO
// ==============================================
app.post('/api/enviar-codigo', async (req, res) => {
  try {
    const { correo } = req.body;
    const q = query(collection(db, 'usuarios'), where('correo', '==', correo));
    const consulta = await getDocs(q);
    if (consulta.empty) return res.json({ mensaje: '❌ Este correo no está registrado' });

    const codigo = Math.floor(100000 + Math.random() * 900000).toString();
    codigosRecuperacion[correo] = { codigo, expiraEn: Date.now() + EXPIRACION_CODIGO };
    console.log('📧 Código generado para', correo, '→', codigo);

    await transportador.sendMail({
      from: CORREO_REMITE,
      to: correo,
      subject: '🔑 Código de Recuperación - BIRDWATCH',
      html: `
        <div style="font-family:Arial; max-width:500px; margin:0 auto; padding:20px; border-radius:10px; background:#f8f9fa;">
          <h2 style="color:#28a745; text-align:center;">🔑 Recuperar Contraseña</h2>
          <p>Hola,</p>
          <p>Hemos recibido una solicitud para restablecer tu contraseña.</p>
          <p style="font-size:18px;"><strong>Tu código es:</strong></p>
          <p style="font-size:32px; font-weight:bold; text-align:center; letter-spacing:8px; color:#28a745; background:#e9ecef; padding:15px; border-radius:8px;">${codigo}</p>
          <p>Válido por 15 minutos.</p>
        </div>
      `
    });

    res.json({ mensaje: '✅ Código enviado a tu correo' });
  } catch (error) {
    console.error('❌ ERROR ENVIAR CÓDIGO:', error);
    res.json({ mensaje: '❌ No se pudo enviar el código: ' + error.message });
  }
});


// ==============================================
// ✅ PASO 2 — VERIFICAR CÓDIGO
// ==============================================
app.post('/api/verificar-codigo', (req, res) => {
  try {
    const { correo, codigo } = req.body;
    console.log('🔍 Verificando código de', correo, '→ enviado:', codigo);
    
    const registro = codigosRecuperacion[correo];
    console.log('📋 Código guardado:', registro);

    if (!registro) {
      return res.json({ mensaje: '❌ No hay solicitud activa', valido: false });
    }
    if (registro.codigo !== codigo) {
      return res.json({ mensaje: '❌ Código incorrecto', valido: false });
    }
    if (Date.now() > registro.expiraEn) {
      delete codigosRecuperacion[correo];
      return res.json({ mensaje: '❌ El código expiró', valido: false });
    }

    console.log('✅ Código VERIFICADO');
    res.json({ mensaje: '✅ Código verificado', valido: true });
  } catch (error) {
    console.error('❌ ERROR VERIFICAR:', error);
    res.json({ mensaje: '❌ Error: ' + error.message, valido: false });
  }
});


// ==============================================
// 🔑 PASO 3 — CAMBIAR CONTRASEÑA ✅ ARREGLADA
// ==============================================
app.post('/api/cambiar-contrasena', async (req, res) => {
  try {
    const { correo, codigo, nuevaContraseña } = req.body;
    console.log('📝 RECIBIDO → correo:', correo, 'codigo:', codigo, 'nuevaContraseña:', nuevaContraseña);

    // 1. Verificar que exista el código
    const registro = codigosRecuperacion[correo];
    if (!registro) {
      console.log('❌ No hay registro para:', correo);
      return res.json({ mensaje: '❌ No hay solicitud activa' });
    }

    // 2. Verificar que el código coincida
    if (registro.codigo !== codigo) {
      console.log('❌ Código no coincide. Guardado:', registro.codigo, '→ Enviado:', codigo);
      return res.json({ mensaje: '❌ Código incorrecto' });
    }

    // 3. Verificar que NO haya expirado
    if (Date.now() > registro.expiraEn) {
      delete codigosRecuperacion[correo];
      console.log('❌ Código expiró');
      return res.json({ mensaje: '❌ El código expiró' });
    }

    // 4. Buscar usuario en Firebase
    const q = query(collection(db, 'usuarios'), where('correo', '==', correo));
    const consulta = await getDocs(q);

    if (consulta.empty) {
      console.log('❌ Usuario no encontrado en Firebase');
      return res.json({ mensaje: '❌ Usuario no encontrado' });
    }

    // 5. Obtener ID y actualizar contraseña
    const usuarioDoc = consulta.docs[0];
    const idUsuario = usuarioDoc.id;
    console.log('✅ Usuario encontrado. ID:', idUsuario);

    const contraseñaHash = crypto.createHash('sha256').update(nuevaContraseña).digest('hex');

    await updateDoc(doc(db, 'usuarios', idUsuario), {
      contraseña: contraseñaHash
    });

    // 6. Borrar código usado
    delete codigosRecuperacion[correo];

    console.log('✅ ✅ CONTRASEÑA ACTUALIZADA EN FIREBASE ✅ ✅');
    res.json({ mensaje: '✅ Contraseña actualizada. Ya puedes iniciar sesión' });

  } catch (error) {
    console.error('❌ ❌ ERROR AL CAMBIAR CONTRASEÑA:', error);
    res.json({ mensaje: '❌ Error: ' + error.message });
  }
});


// ==============================================
// 🚀 INICIAR SERVIDOR
// ==============================================
app.listen(PUERTO, () => {
  console.log(`✅ Servidor corriendo en el puerto ${PUERTO}`);
  console.log(`🔒 Bloqueo: ${MAX_INTENTOS} intentos → ${TIEMPO_BLOQUEO/60000} minutos`);
});