import { Component, signal, OnInit, OnDestroy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { AuthService } from '@core/services/auth.service';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule],
  templateUrl: './login.component.html',
  styleUrls: ['./login.component.css']
})
export class LoginComponent implements OnInit, OnDestroy {
  loginForm: FormGroup;

  hideLoginPassword = signal(true);
  hideRecoveryPassword = signal(true);
  mostrarReglasRecuperar = signal(false);
  enviandoCodigo = signal(false);
  private reglasTimerRecuperar: any;

  errorMessage = signal<string>('');
  cargandoLogin = signal<boolean>(false);

  // Estado 2FA por correo
  pendiente2fa = signal<boolean>(false);
  correo2fa = signal<string>('');
  codigo2fa = '';
  confiarDispositivo = true;
  verificando2fa = signal<boolean>(false);
  segundos2fa = signal<number>(0);
  private contador2fa: any;

  mostrarRecuperar = signal(false);
  correoEnviado = signal(false);
  codigoValido = signal(false);
  codigoIngresado = '';
  segundosRestantes = signal(0);
  private contador: any;

  mensajeRecuperar = signal('');
  cuentaRecuperar = '';
  correoRecuperar = '';
  claveNueva = '';
  confirmarClaveNueva = '';

  private route = inject(ActivatedRoute);
  cuentaActivada = false;

  constructor(
    private fb: FormBuilder,
    private authService: AuthService,
    private router: Router
  ) {
    this.loginForm = this.fb.group({
      cuenta: ['', [Validators.required, Validators.minLength(4)]],
      clave: ['', [Validators.required, Validators.minLength(4)]],
      rememberMe: [true]
    });
  }

  ngOnInit(): void {
    this.cuentaActivada = this.route.snapshot.queryParamMap.get('activada') === '1';
    const savedUser = localStorage.getItem('remembered_cuenta');
    if (savedUser) {
      this.loginForm.patchValue({ cuenta: savedUser, rememberMe: true });
    }
  }

  ngOnDestroy(): void {
    clearInterval(this.contador);
    clearInterval(this.contador2fa);
    clearTimeout(this.reglasTimerRecuperar);
  }

  activarReglasRecuperar(): void {
    if (this.reglasTimerRecuperar) {
      clearTimeout(this.reglasTimerRecuperar);
      this.reglasTimerRecuperar = null;
    }
    this.mostrarReglasRecuperar.set(true);
  }

  ocultarReglasRecuperar(): void {
    this.reglasTimerRecuperar = setTimeout(() => this.mostrarReglasRecuperar.set(false), 200);
  }

  tieneMinimo(valor: string): boolean { return (valor || '').length >= 8; }
  tieneMayuscula(valor: string): boolean { return /[A-Z]/.test(valor || ''); }
  tieneNumero(valor: string): boolean { return /[0-9]/.test(valor || ''); }
  tieneSimbolo(valor: string): boolean { return /[^A-Za-z0-9]/.test(valor || ''); }

  toggleLoginPasswordVisibility(): void { this.hideLoginPassword.update(v => !v); }
  toggleRecoveryPasswordVisibility(): void { this.hideRecoveryPassword.update(v => !v); }

  onSubmit(): void {
    const cuentaCtrl = this.loginForm.get('cuenta');
    const claveCtrl = this.loginForm.get('clave');

    if (!cuentaCtrl?.value || !claveCtrl?.value) {
      this.loginForm.markAllAsTouched();
      this.errorMessage.set('Por favor, completa todos los campos obligatorios para iniciar sesión.');
      return;
    }

    this.errorMessage.set('');
    this.cargandoLogin.set(true);

    const { cuenta, clave, rememberMe } = this.loginForm.value;
    if (rememberMe) localStorage.setItem('remembered_cuenta', cuenta);
    else localStorage.removeItem('remembered_cuenta');

    this.confiarDispositivo = !!rememberMe;

    this.authService.login({ cuenta, clave }).subscribe({
      next: (res) => {
        this.cargandoLogin.set(false);
        if (res?.requiere2fa) {
          this.pendiente2fa.set(true);
          this.correo2fa.set(res?.correoEnmascarado || 'tu correo registrado');
          this.codigo2fa = '';
          this.iniciarContador2fa(60);
          return;
        }
        const roles: string[] = res?.roles ?? [];
        this.router.navigateByUrl(this.rutaSegunRol(roles));
      },
      error: (err) => {
        this.cargandoLogin.set(false);
        this.errorMessage.set(this.extraerError(err, 'Usuario o contraseña incorrectos.'));
      }
    });
  }

  confirmar2fa(): void {
    const codigo = (this.codigo2fa || '').trim();
    if (!/^\d{6}$/.test(codigo)) {
      this.errorMessage.set('Ingrese el código numérico de 6 dígitos enviado a su correo.');
      return;
    }

    this.errorMessage.set('');
    this.verificando2fa.set(true);

    this.authService.verificar2fa(codigo, this.confiarDispositivo).subscribe({
      next: (res) => {
        this.verificando2fa.set(false);
        clearInterval(this.contador2fa);
        this.pendiente2fa.set(false);
        const roles: string[] = res?.roles ?? [];
        this.router.navigateByUrl(this.rutaSegunRol(roles));
      },
      error: (err) => {
        this.verificando2fa.set(false);
        this.errorMessage.set(this.extraerError(err, 'No se pudo verificar el código.'));
      }
    });
  }

  reenviarCodigo2fa(): void {
    if (this.segundos2fa() > 0) return;
    this.errorMessage.set('');
    this.authService.reenviar2fa().subscribe({
      next: () => {
        this.codigo2fa = '';
        this.iniciarContador2fa(60);
      },
      error: (err) => {
        this.errorMessage.set(this.extraerError(err, 'No se pudo reenviar el código.'));
      }
    });
  }

  cancelar2fa(): void {
    clearInterval(this.contador2fa);
    this.segundos2fa.set(0);
    this.codigo2fa = '';
    this.pendiente2fa.set(false);
    this.errorMessage.set('');
  }

  private iniciarContador2fa(segundos: number): void {
    clearInterval(this.contador2fa);
    this.segundos2fa.set(segundos);
    this.contador2fa = setInterval(() => {
      const n = this.segundos2fa() - 1;
      this.segundos2fa.set(n);
      if (n <= 0) clearInterval(this.contador2fa);
    }, 1000);
  }

  private extraerError(err: any, fallback: string): string {
    if (err?.status === 0) {
      return 'No hay conexión con el servidor. Verifique su internet e intente nuevamente.';
    }
    if (typeof err?.error === 'string' && err.error.trim()) {
      return err.error;
    }
    if (typeof err?.error?.mensaje === 'string' && err.error.mensaje.trim()) {
      return err.error.mensaje;
    }
    return fallback;
  }

  private rutaSegunRol(roles: string[]): string {
    const tiene = (rol: string) => roles.some(r => r.toUpperCase().includes(rol));
    if (tiene('ADMIN_SISTEMA')) return '/usuarios';
    if (tiene('ALMACENERO')) return '/productos';
    if (tiene('VENDEDOR')) return '/ventas';
    // El gerente consulta el negocio: empieza en el reporte de ventas
    if (tiene('GERENTE')) return '/reportes';
    return '/clientes';
  }

  // ENVIO DE CODIGO DE RECUPERACION
  enviarCodigo(): void {
    const correo = (this.correoRecuperar || '').trim();
    const formatoValido = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(correo);
    if (!formatoValido) {
      this.mensajeRecuperar.set('Ingrese un correo válido, con @ y punto.');
      return;
    }
    if (this.segundosRestantes() > 0 || this.enviandoCodigo()) return;

    this.enviandoCodigo.set(true);
    this.mensajeRecuperar.set('');
    this.authService.solicitarCodigo(correo).subscribe({
      next: () => {
        this.enviandoCodigo.set(false);
        this.correoEnviado.set(true);
        this.codigoValido.set(false);
        this.codigoIngresado = '';
        this.segundosRestantes.set(180);
        this.mensajeRecuperar.set('');
        clearInterval(this.contador);
        this.contador = setInterval(() => {
          const n = this.segundosRestantes() - 1;
          this.segundosRestantes.set(n);
          if (n <= 0) clearInterval(this.contador);
        }, 1000);
      },
      error: (err) => {
        this.enviandoCodigo.set(false);
        this.mensajeRecuperar.set(this.extraerError(err, 'No se pudo enviar el código.'));
      }
    });
  }

  validarCodigo(): void {
    this.authService.validarCodigo(this.correoRecuperar, this.codigoIngresado).subscribe({
      next: () => {
        this.codigoValido.set(true);
        this.mensajeRecuperar.set('');
      },
      error: (err) => {
        this.mensajeRecuperar.set(this.extraerError(err, 'Código incorrecto.'));
      }
    });
  }

  volverAlLogin(): void {
    this.mostrarRecuperar.set(false);
    this.correoEnviado.set(false);
    this.codigoValido.set(false);
    this.mensajeRecuperar.set('');
  }

  recuperarClave(): void {
    if (this.claveNueva !== this.confirmarClaveNueva) {
      this.mensajeRecuperar.set('Las claves no coinciden.');
      return;
    }
    if (!this.tieneMinimo(this.claveNueva) || !this.tieneMayuscula(this.claveNueva)
        || !this.tieneNumero(this.claveNueva) || !this.tieneSimbolo(this.claveNueva)) {
      this.mensajeRecuperar.set('La clave no cumple los requisitos.');
      return;
    }

    this.authService.cambiarClave(this.correoRecuperar, this.codigoIngresado, this.claveNueva)
      .subscribe({
        next: () => {
          this.mensajeRecuperar.set('Se realizó el cambio de clave. Ya puede iniciar sesión.');
          this.claveNueva = '';
          this.confirmarClaveNueva = '';
        },
        error: (err) => {
          this.mensajeRecuperar.set(this.extraerError(err, 'No se pudo cambiar la clave.'));
        }
      });
  }

  cerrarAvisoRecuperar(): void {
    const fueExito = this.mensajeRecuperar().includes('cambio de clave');
    this.mensajeRecuperar.set('');
    if (fueExito) {
      this.mostrarRecuperar.set(false);
      this.correoEnviado.set(false);
      this.codigoValido.set(false);
    }
  }
}