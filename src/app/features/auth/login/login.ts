import {  Component, OnInit , ChangeDetectionStrategy, signal } from '@angular/core';
import { SharedModule } from '../../../shared/shared-module';
import {
  FormGroup,
  FormBuilder,
  Validators,
  AbstractControl,
  ValidationErrors,
  ReactiveFormsModule
} from '@angular/forms';
import { Router } from '@angular/router';
import Swal from 'sweetalert2';
import { HttpErrorResponse } from '@angular/common/http';
import { LoginResponse, LoginS } from '../service/login-s';
import { guardarRefresh } from '../../../core/security/renovacion-token';

function emailOrDocValidator(control: AbstractControl): ValidationErrors | null {
  const v: string = (control.value ?? '').toString().trim();
  if (!v) return { required: true };
  const isEmail = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
  // Acepta el usuario con prefijo de tipo de documento ('C1005851505' cédula,
  // 'P1005851505' extranjería/permiso) y también la cédula pelada de siempre.
  // El backend traduce el prefijo; el número se guarda limpio.
  const isDoc = /^[A-Za-z]?\d{4,30}$/.test(v);
  return isEmail || isDoc ? null : { emailOrDoc: true };
}

/**
 * 2026-11-08: ms-auth-admin ya no da sesión con la clave INICIAL (= número de documento), que la
 * sabe cualquiera que sepa la cédula. Responde 403 `{codigo: 'CLAVE_INICIAL', message,
 * login_recuperacion}` sin token, y la persona crea su clave con un código que llega a su correo
 * principal (solicitar-otp → verificar-otp → reset-contrasena). Después entra con ella.
 */
export const CODIGO_CLAVE_INICIAL = 'CLAVE_INICIAL';

/** Intentos por código en ms-auth-admin (RecuperacionClaveFreno): el 5.º errado lo anula. */
export const MAX_INTENTOS_CODIGO = 5;

const MSG_CLAVE_INICIAL = 'Por seguridad, su clave inicial (su número de documento) ya no sirve para entrar. '
  + 'Le enviaremos un código a su correo para que cree una clave nueva.';

function esClaveInicial(e: any): boolean {
  return e?.status === 403 && e?.error?.codigo === CODIGO_CLAVE_INICIAL;
}

/** Texto con el que el backend niega un paso (429 topes, 403 cuenta no activa…), en `message`. */
function mensajeDelBackend(e: HttpErrorResponse | any): string | null {
  const msg = e?.error?.message;
  return typeof msg === 'string' && msg.trim() ? msg.trim() : null;
}

/** Vigencia del código de recuperación en ms-auth-admin (OtpRecoveryService.DURACION_MINUTOS). */
const VIGENCIA_CODIGO_MS = 15 * 60 * 1000;

/**
 * ¿La clave es el número de documento, escrito como sea? Misma regla que el backend
 * (ClaveInicialException.esDocumento): solo letras y dígitos, sin letras al principio (prefijo de
 * tipo), sin ceros a la izquierda y sin distinguir mayúsculas; un núcleo de menos de 4 no cuenta.
 */
export function esClaveDeDocumento(clave: unknown, documento: unknown): boolean {
  const nucleo = (v: unknown) => String(v ?? '').replace(/[^A-Za-z0-9]/g, '')
    .replace(/^[A-Za-z]+/, '').replace(/^0+/, '').toUpperCase();
  const doc = nucleo(documento);
  return doc.length >= 4 && doc === nucleo(clave);
}

function clavesIguales(group: AbstractControl): ValidationErrors | null {
  const a = group.get('clave')?.value;
  const b = group.get('confirmar')?.value;
  return a && b && a !== b ? { distintas: true } : null;
}

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-login',
  // Si tu SharedModule ya exporta ReactiveFormsModule, no necesitas importarlo aquí.
  // Lo incluyo por claridad.
  imports: [SharedModule, ReactiveFormsModule],
  templateUrl: './login.html',
  styleUrl: './login.css',
  standalone: true
} )
export class Login implements OnInit {
  loginForm!: FormGroup;
  hide = true;
  loading = false;

  // ── Clave inicial: crear una clave con el código del correo ──────────────────────────
  /** Pantalla visible. Señales: el componente es OnPush y estos cambios llegan tras un await. */
  readonly paso = signal<'login' | 'codigo' | 'clave'>('login');
  readonly enviando = signal(false);
  readonly correoEnmascarado = signal('');
  codigoForm!: FormGroup;
  claveForm!: FormGroup;
  /** Documento de la cuenta (`login_recuperacion`): con él se pide y se verifica el código. */
  private documento = '';
  private resetToken = '';
  /** Códigos errados (401) con el código vigente; vuelve a 0 con cada código enviado. */
  private errados = 0;
  /**
   * Último código pedido. Volver a entrar con la cédula no pide otro mientras siga vivo: cada
   * envío anula el anterior (el del buzón dejaría de servir) y gasta los topes de la recuperación.
   */
  private ultimoEnvio: { documento: string; correo: string; en: number } | null = null;

  constructor(
    private fb: FormBuilder,
    private loginS: LoginS,
    private router: Router,
  ) { }

  ngOnInit(): void {
    this.loginForm = this.fb.group({
      login: ['', [Validators.required, emailOrDocValidator]],
      password: ['', [Validators.required]],
    });
    this.codigoForm = this.fb.group({
      codigo: ['', [Validators.required, Validators.pattern(/^\s*\d{3}\s?\d{3}\s*$/)]],
    });
    this.claveForm = this.fb.group({
      clave: ['', [Validators.required]],
      confirmar: ['', [Validators.required]],
    }, { validators: clavesIguales });
  }

  // Normaliza texto (trim)
  private norm(v: any): string {
    return (v ?? '').toString().trim();
  }

  // Obtiene el nombre de rol en mayúsculas desde varios formatos posibles
  private getRolNombre(user: any): string {
    const r = user?.rol ?? user?.role ?? user?.roles ?? null;

    if (!r) return '';
    if (typeof r === 'string') return r.toUpperCase();

    if (Array.isArray(r)) {
      // toma el primero no-vacío
      const first = r.find((x: any) => !!x);
      if (!first) return '';
      if (typeof first === 'string') return first.toUpperCase();
      return String(first?.nombre ?? '').toUpperCase();
    }

    // objeto { id, nombre }
    return String(r?.nombre ?? '').toUpperCase();
  }

  async onSubmit(): Promise<void> {
    if (this.loading) return;

    if (this.loginForm.invalid) {
      this.loginForm.markAllAsTouched();
      return;
    }

    // Quitar espacios antes de enviar
    const login = this.norm(this.loginForm.get('login')?.value);
    const password = this.norm(this.loginForm.get('password')?.value);

    if (!login || !password) {
      this.loginForm.markAllAsTouched();
      return;
    }

    this.loading = true;

    try {
      // 1) Login en backend (un solo llamado)
      const resp = await this.loginS.login(login, password); // esperado: { token, user }
      await this.entrarCon(resp);
    } catch (err: any) {
      if (esClaveInicial(err)) {
        // La clave era la suya, pero es la inicial: sin token. Sigue por el código del correo.
        const doc = typeof err?.error?.login_recuperacion === 'string' && err.error.login_recuperacion.trim()
          ? err.error.login_recuperacion.trim()
          : password; // la clave inicial ES el documento
        await this.iniciarClaveInicial(doc, mensajeDelBackend(err) ?? MSG_CLAVE_INICIAL);
        return;
      }
      // Manejo de errores más claro
      let text = 'Ocurrió un error inesperado. Inténtalo de nuevo.';
      if (err?.status === 0) {
        text = 'No hay conexión con el servidor. Verifica tu internet o VPN.';
      } else if (err?.status === 404) {
        text = 'El usuario no existe. Verifica el correo o documento ingresado.';
      } else if (err?.status === 401 || err?.status === 403) {
        text = 'Usuario o contraseña incorrectos.';
      } else if (err?.message) {
        text = err.message;
      }

      await Swal.fire({
        icon: 'error',
        title: 'No pudimos iniciar sesión',
        text,
      });
    } finally {
      this.loading = false;
    }
  }

  /** Guarda la sesión y lleva a la pantalla de su rol. */
  private async entrarCon(resp: LoginResponse): Promise<void> {
    if (!resp?.token) {
      throw { message: 'Respuesta inválida del servidor', code: 'INVALID_RESPONSE' };
    }

    // 2) Guardar token
    localStorage.setItem('key', resp.token);
    // Refresh token para renovar el access token (solo si el backend lo emite; si no, se
    // borra el de una sesion anterior).
    guardarRefresh(resp.refresh_token);

    // 3) Obtener datos extendidos del usuario (si falla, uso el del login)
    const user = resp?.user ?? null;
    if (!user) {
      throw { message: 'No se pudo obtener el usuario', code: 'NO_USER' };
    }

    // 4) Guardar usuario
    localStorage.setItem('user', JSON.stringify(user));

    // 5) Redirección por rol
    const rolNombre = this.getRolNombre(user); // e.g. 'ADMIN', 'SIN-ASIGNAR', etc.
    if (rolNombre === 'SIN-ASIGNAR') {
      await this.router.navigate(['/formulario/formulario-vacantes-prueba']);
    } else {
      await this.router.navigate(['/dashboard/desprendibles-de-pago']);
    }
  }

  // ── Clave inicial ───────────────────────────────────────────────────────────────────

  /** Pide el código al correo principal y pasa a «Escriba el código». Si se niega, lo dice. */
  private async iniciarClaveInicial(documento: string, mensaje: string): Promise<void> {
    this.loginForm.patchValue({ password: '' });
    const previo = this.ultimoEnvio;
    if (previo && previo.documento === documento && Date.now() - previo.en < VIGENCIA_CODIGO_MS) {
      this.documento = documento;
      this.correoEnmascarado.set(previo.correo);
      this.codigoForm.reset();
      this.paso.set('codigo');
      await Swal.fire({
        icon: 'info',
        title: 'Revise su correo',
        text: `Hace poco le enviamos un código a ${previo.correo}: escríbalo aquí. `
          + 'Si no le llegó, pida otro con «Reenviar código».',
      });
      return;
    }
    try {
      const resp = await this.loginS.solicitarOtp(documento);
      this.ultimoEnvio = { documento, correo: resp.correo_enmascarado, en: Date.now() };
      this.documento = documento;
      this.errados = 0;
      this.correoEnmascarado.set(resp.correo_enmascarado);
      this.codigoForm.reset();
      this.paso.set('codigo');
      await Swal.fire({
        icon: 'info',
        title: 'Cree una clave nueva',
        text: `${mensaje} Se lo enviamos a ${resp.correo_enmascarado}. `
          + 'Si ese correo no es suyo o no le llega, comuníquese con su oficina.',
      });
    } catch (e: any) {
      await Swal.fire({
        icon: 'error',
        title: 'No pudimos enviarle el código',
        text: `${mensaje} ${mensajeDelBackend(e) ?? 'Intente de nuevo en unos minutos o comuníquese con su oficina.'}`,
      });
    }
  }

  async verificarCodigo(): Promise<void> {
    if (this.codigoForm.invalid || this.enviando()) {
      this.codigoForm.markAllAsTouched();
      return;
    }
    this.enviando.set(true);
    const codigo = String(this.codigoForm.value.codigo ?? '').replace(/\s/g, '');
    try {
      const resp = await this.loginS.verificarOtp(this.documento, codigo);
      this.resetToken = resp.reset_token;
      this.claveForm.reset();
      this.paso.set('clave');
    } catch (e: any) {
      if (e?.status === 429 || e?.status === 403) {
        await Swal.fire({ icon: 'error', title: 'No se pudo verificar', text: mensajeDelBackend(e) ?? 'Intente más tarde.' });
      } else if (e?.status === 401) {
        // El 401 es el mismo para un código errado, vencido o anulado: la cuenta la lleva el front.
        this.errados++;
        await Swal.fire(this.errados >= MAX_INTENTOS_CODIGO
          ? { icon: 'error', title: 'Código anulado',
              text: 'Por seguridad este código ya no sirve: se escribió mal demasiadas veces. Pida otro con «Reenviar código».' }
          : { icon: 'error', title: 'Código incorrecto',
              text: 'El código no es válido o ya venció. Revíselo en su correo o pida otro con «Reenviar código».' });
      } else {
        await Swal.fire({ icon: 'error', title: 'Error', text: 'No se pudo verificar el código. Intente de nuevo.' });
      }
    } finally {
      this.enviando.set(false);
    }
  }

  async reenviarCodigo(): Promise<void> {
    if (this.enviando()) return;
    this.enviando.set(true);
    try {
      const resp = await this.loginS.solicitarOtp(this.documento);
      this.errados = 0;
      this.correoEnmascarado.set(resp.correo_enmascarado);
      this.ultimoEnvio = { documento: this.documento, correo: resp.correo_enmascarado, en: Date.now() };
      this.codigoForm.reset();
      await Swal.fire({ icon: 'success', title: 'Código reenviado', text: 'Revise su correo.', timer: 2500, showConfirmButton: false });
    } catch (e: any) {
      // Un envío negado no anula el código que ya tiene: el contador no se toca.
      await Swal.fire({ icon: 'error', title: 'No se pudo reenviar', text: mensajeDelBackend(e) ?? 'Intente de nuevo en unos minutos.' });
    } finally {
      this.enviando.set(false);
    }
  }

  /** Guarda la clave nueva y entra con ella. */
  async guardarClave(): Promise<void> {
    if (this.claveForm.invalid || this.enviando()) {
      this.claveForm.markAllAsTouched();
      return;
    }
    const clave = String(this.claveForm.value.clave ?? '');
    if (esClaveDeDocumento(clave, this.documento)) {
      await Swal.fire({
        icon: 'warning',
        title: 'Elija otra clave',
        text: 'La clave nueva no puede ser su número de documento: esa la puede adivinar cualquiera.',
      });
      return;
    }
    this.enviando.set(true);
    try {
      await this.loginS.resetContrasena(this.resetToken, clave);
    } catch (e: any) {
      await Swal.fire({ icon: 'error', title: 'No se pudo guardar la clave',
        text: mensajeDelBackend(e) ?? 'Intente de nuevo. Si el problema sigue, pida otro código.' });
      this.enviando.set(false);
      return;
    }
    const documento = this.documento;
    this.ultimoEnvio = null; // el código ya se gastó
    this.volverAlLogin();
    this.loginForm.patchValue({ login: documento, password: '' });
    try {
      await this.entrarCon(await this.loginS.login(documento, clave));
    } catch {
      await Swal.fire({ icon: 'success', title: 'Clave creada',
        text: 'Su clave quedó guardada. Entre con su número de documento y la clave nueva.' });
    } finally {
      this.enviando.set(false);
    }
  }

  volverAlLogin(): void {
    this.documento = '';
    this.resetToken = '';
    this.errados = 0;
    this.correoEnmascarado.set('');
    this.paso.set('login');
  }
}
