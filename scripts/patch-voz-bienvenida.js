// "Bienvenido" al abrir el comunicador, y aviso cuando el navegador tiene la voz bloqueada.
//
// Chrome y Edge no dejan sonar nada (ni la voz del sistema ni el audio de las voces externas) hasta que
// la página recibe un primer clic, toque o tecla. Con la superposición las celdas se eligen sin hacer
// clic, así que la voz quedaba muda hasta que alguien apretaba "probar" en los ajustes (ese clic la
// desbloqueaba). Comunicador Ebano habilita el audio desde el arranque, así que ahí no pasa.
//
// Cuando entra el usuario (login o sesión guardada), una sola vez por carga de la página:
//   - si el audio está habilitado, se dice "Bienvenido" enseguida;
//   - si no, se muestra "Tocá la pantalla una vez para activar la voz" hasta el primer toque, que saca
//     el aviso y dice "Bienvenido".
// Se decide probando el audio mismo (un AudioContext nuevo arranca "running" o "suspended"): la voz
// del sistema sigue la misma regla del navegador, así que el aviso vale para los dos motores.
//
// Va después de patch-voz-local.js. Las anclas son exactas: si upstream cambia, el build FALLA.
const fs = require('fs');

const file = 'src/js/service/speechService.js';
let s = fs.readFileSync(file, 'utf8');

if (s.includes('EBANO_TEXTO_BIENVENIDA')) {
    console.log('patch-voz-bienvenida: ya aplicado, salteando.');
    process.exit(0);
}

function replace(label, anchor, replacement) {
    const n = s.split(anchor).length - 1;
    if (n !== 1) {
        console.error(`patch-voz-bienvenida: ancla "${label}" encontrada ${n} veces en ${file} (se esperaba 1). ¿Cambió upstream? Abortando.`);
        process.exit(1);
    }
    s = s.replace(anchor, () => replacement);
    console.log(`patch-voz-bienvenida: OK [${label}]`);
}

replace('import-mainvue',
    "import { i18nService } from './i18nService';",
    "import { i18nService } from './i18nService';\nimport { MainVue as ebanoMainVue } from '../vue/mainVue.js';");

replace('bienvenida-al-entrar',
    '$(document).on(constants.EVENT_USERSETTINGS_UPDATED, updateSettings);',
    `$(document).on(constants.EVENT_USERSETTINGS_UPDATED, updateSettings);

// ── EBANO: "Bienvenido" al abrir el comunicador, y aviso si el navegador bloquea la voz ──
// Ver scripts/patch-voz-bienvenida.js en el repo de Ébano.
const EBANO_TEXTO_BIENVENIDA = 'Bienvenido';
const EBANO_AVISO_VOZ = 'Tocá la pantalla una vez para activar la voz';
const EBANO_EVENTOS_TOQUE = ['pointerup', 'touchend', 'keydown'];
let _ebanoBienvenidaPedida = false;
let _ebanoEsperandoToque = false;

// Un AudioContext nuevo arranca "running" si el navegador deja sonar audio, y "suspended" si todavía
// hace falta un toque.
function ebanoAudioHabilitado() {
    try {
        let Contexto = window.AudioContext || window.webkitAudioContext;
        if (!Contexto) {
            return true;
        }
        let contexto = new Contexto();
        let habilitado = contexto.state === 'running';
        contexto.close().catch(() => {});
        return habilitado;
    } catch (e) {
        return true;
    }
}

function ebanoAlPrimerToque() {
    EBANO_EVENTOS_TOQUE.forEach((tipo) => document.removeEventListener(tipo, ebanoAlPrimerToque, true));
    if (!_ebanoEsperandoToque) {
        return;
    }
    _ebanoEsperandoToque = false;
    try {
        ebanoMainVue.clearTooltip();
    } catch (e) {
        log.warn('ebano: no pude sacar el aviso de la voz', e);
    }
    speechService.speak(EBANO_TEXTO_BIENVENIDA);
}

async function ebanoBienvenida() {
    if (_ebanoBienvenidaPedida) {
        return;
    }
    _ebanoBienvenidaPedida = true;
    await initPromise;
    if (ebanoAudioHabilitado()) {
        speechService.speak(EBANO_TEXTO_BIENVENIDA);
        return;
    }
    _ebanoEsperandoToque = true;
    try {
        ebanoMainVue.setTooltip(EBANO_AVISO_VOZ, { msgType: 'warn', closeOnNavigate: false });
    } catch (e) {
        log.warn('ebano: no pude mostrar el aviso de la voz', e);
    }
    EBANO_EVENTOS_TOQUE.forEach((tipo) => document.addEventListener(tipo, ebanoAlPrimerToque, true));
}

$(document).on(constants.EVENT_USER_CHANGED, ebanoBienvenida);`);

fs.writeFileSync(file, s);
console.log('patch-voz-bienvenida: aplicado.');
