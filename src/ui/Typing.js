/**
 * Typing.js — Ver lo que escribes aunque el teclado tape el campo
 *
 * En teléfono y tableta, si el campo queda debajo del teclado, sale arriba un cuadro con el mismo texto
 * y el cursor. Se escribe en el campo de siempre: esto solo lo refleja. Sirve para todos los campos.
 *
 * En pantalla completa muchos navegadores no avisan cuánto mide el teclado; ahí se calcula por el lugar del campo.
 */

const FIELD = 'textarea, input:not([type]), input[type="text"], input[type="search"]';
const KEYBOARD = 120;                                  // px: si la pantalla se encoge más que esto, es el teclado
const vv = window.visualViewport;

let _box, _label, _before, _after, _field = null, _full = 0, _shrank = false;

export function initTyping() {
    if (!matchMedia('(any-pointer: coarse)').matches) return;
    _box = document.createElement('div');
    _box.id = 'typing';
    _box.hidden = true;
    _box.innerHTML = '<div class="typing__in" aria-hidden="true"><small></small><p><span></span><i></i><span></span></p></div><button class="btn btn--go" aria-label="OK">✓</button>';
    document.body.append(_box);
    _label = _box.querySelector('small');
    [_before, _after] = _box.querySelectorAll('span');
    _box.querySelector('button').addEventListener('click', () => _field?.blur());

    document.addEventListener('focusin', e => {
        if (!e.target.matches(FIELD) || e.target.inputMode === 'none' || e.target.readOnly) return;
        if (!_field) { _full = vv?.height ?? innerHeight; _shrank = false; }
        _field = e.target;
        _show();
        setTimeout(_show, 400);                        // ya que subió el teclado
    });
    document.addEventListener('focusout', () => { _field = null; _show(); });
    for (const type of ['input', 'selectionchange']) document.addEventListener(type, () => _field && _show());
    vv?.addEventListener('resize', () => _field && _show());
    addEventListener('orientationchange', () => { _full = 0; });
}

function _covered() {
    const { top, bottom, height } = _field.getBoundingClientRect(), view = vv?.height ?? innerHeight;
    if (!height) return false;
    if (_full - view > KEYBOARD) { _shrank = true; return bottom > (vv.offsetTop + view) || top < vv.offsetTop; }
    if (_shrank) return false;                         // se encogió y volvió: ya cerró el teclado
    return bottom > innerHeight * (innerWidth > innerHeight ? 0.3 : 0.5);
}

function _show() {
    if (!_field?.isConnected) _field = null;
    const on = !!_field && _covered();
    _box.hidden = !on;
    document.body.classList.toggle('typing', on);
    if (!on) return;
    const text = _field.value, at = _field.selectionStart ?? text.length;
    _label.textContent  = _field.placeholder || _field.getAttribute('aria-label') || '';
    _before.textContent = text.slice(0, at);
    _after.textContent  = text.slice(at);
    _box.style.top = `${(vv?.offsetTop ?? 0) + 8}px`;
    _box.querySelector('i').scrollIntoView({ block: 'nearest' });
}
