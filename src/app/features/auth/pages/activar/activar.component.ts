import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { HttpClient, HttpParams } from '@angular/common/http';
import { API_URL } from '../../../../core/constants/api.constants';

export interface InfoActivacion {
  usuario: string;
  cargo: string;
}

@Component({
  selector: 'app-activar',
  standalone: true,
  imports: [CommonModule, FormsModule],
  styles: [`
    .activar-bg {
      background: #1a1a1a;
      min-height: 100vh;
    }
    .activar-card {
      width: 540px;
      max-width: 95vw;
      border-top: 4px solid #f97316;
    }
    .btn-naranja {
      background: #f97316;
      color: #fff;
      font-weight: 500;
    }
    .btn-naranja:hover:not(:disabled) {
      background: #ea580c;
      color: #fff;
    }
    .identidad-box {
      background: #fff7ed;
      border: 1px solid #fed7aa;
      border-left: 4px solid #f97316;
    }
    .form-control:focus {
      border-color: #f97316;
      box-shadow: 0 0 0 0.2rem rgba(249, 115, 22, 0.2);
    }
  `],
  template: `
    <div class="d-flex justify-content-center align-items-center activar-bg p-3">
      <div class="bg-white rounded-3 shadow p-4 activar-card">
        <h5 class="text-center fw-bold mb-3" style="color:#f97316;">Activar cuenta</h5>

        @if (cargando()) {
          <div class="text-center text-muted py-4 small">
            <div class="spinner-border spinner-border-sm me-2" style="color:#f97316;" role="status"></div>
            Verificando identidad y enlace de activación...
          </div>
        }

        @if (!cargando() && mensaje()) {
          <div class="alert py-2 small" [class.alert-success]="exito()" [class.alert-danger]="!exito()">
            {{ mensaje() }}
          </div>
        }

        @if (!cargando() && exito()) {
          <button type="button" class="btn w-100 btn-naranja" (click)="irAlLogin()">
            Ir a iniciar sesión
          </button>
        }

        @if (!cargando() && datosUsuario() && !exito()) {
          <div class="rounded-2 p-3 mb-3 identidad-box">
            <div class="text-uppercase fw-semibold mb-1" style="font-size: 0.72rem; color: #c2410c; letter-spacing: 0.04em;">
              Cuenta por activar
            </div>
            <div class="fw-bold text-dark fs-6">
              <i class="bi bi-person-badge me-1" style="color:#f97316;"></i>
              {{ datosUsuario()!.usuario }}
            </div>
            <div class="small text-secondary mt-1">
              Cargo asignado: <span class="fw-semibold text-dark">{{ datosUsuario()!.cargo }}</span>
            </div>
          </div>

          <form (ngSubmit)="activar()" novalidate>
            <div class="d-flex flex-column flex-sm-row gap-3 mb-3">
              <div class="flex-grow-1">
                <label class="form-label small fw-medium">Nueva clave</label>
                <div class="input-group mb-2">
                  <input
                    [type]="verClave() ? 'text' : 'password'"
                    class="form-control"
                    name="clave"
                    [(ngModel)]="clave"
                    (focus)="mostrarReglas.set(true)"
                    autocomplete="new-password"
                  />
                  <button
                    type="button"
                    class="btn btn-outline-secondary"
                    (click)="verClave.set(!verClave())"
                    aria-label="Mostrar u ocultar nueva clave"
                  >
                    <i class="bi" [class.bi-eye]="!verClave()" [class.bi-eye-slash]="verClave()"></i>
                  </button>
                </div>

                <label class="form-label small fw-medium">Confirmar clave</label>
                <div class="input-group">
                  <input
                    [type]="verConfirmar() ? 'text' : 'password'"
                    class="form-control"
                    name="confirmar"
                    [(ngModel)]="confirmar"
                    autocomplete="new-password"
                  />
                  <button
                    type="button"
                    class="btn btn-outline-secondary"
                    (click)="verConfirmar.set(!verConfirmar())"
                    aria-label="Mostrar u ocultar confirmación de clave"
                  >
                    <i class="bi" [class.bi-eye]="!verConfirmar()" [class.bi-eye-slash]="verConfirmar()"></i>
                  </button>
                </div>
              </div>

              @if (mostrarReglas()) {
                <div class="border rounded-2 p-2 small bg-light" style="min-width: 190px;">
                  <div class="fw-semibold mb-1 text-dark">Tu clave debe tener:</div>
                  <div [class.text-success]="tieneMin()" [class.text-danger]="!tieneMin()">
                    <i class="bi me-1" [class.bi-check-circle-fill]="tieneMin()" [class.bi-x-circle]="!tieneMin()"></i>
                    Mínimo 8 caracteres
                  </div>
                  <div [class.text-success]="tieneMayus()" [class.text-danger]="!tieneMayus()">
                    <i class="bi me-1" [class.bi-check-circle-fill]="tieneMayus()" [class.bi-x-circle]="!tieneMayus()"></i>
                    Una letra mayúscula
                  </div>
                  <div [class.text-success]="tieneMinus()" [class.text-danger]="!tieneMinus()">
                    <i class="bi me-1" [class.bi-check-circle-fill]="tieneMinus()" [class.bi-x-circle]="!tieneMinus()"></i>
                    Una letra minúscula
                  </div>
                  <div [class.text-success]="tieneSimbolo()" [class.text-danger]="!tieneSimbolo()">
                    <i class="bi me-1" [class.bi-check-circle-fill]="tieneSimbolo()" [class.bi-x-circle]="!tieneSimbolo()"></i>
                    Un símbolo
                  </div>
                </div>
              }
            </div>

            <button type="submit" class="btn w-100 btn-naranja" [disabled]="enviando()">
              @if (enviando()) {
                <span class="spinner-border spinner-border-sm me-2" role="status"></span>
                Activando...
              } @else {
                Activar cuenta
              }
            </button>
          </form>
        }
      </div>
    </div>
  `
})
export class ActivarComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private http = inject(HttpClient);

  token = '';
  clave = '';
  confirmar = '';

  cargando = signal(true);
  enviando = signal(false);
  datosUsuario = signal<InfoActivacion | null>(null);
  mensaje = signal('');
  exito = signal(false);
  mostrarReglas = signal(false);
  verClave = signal(false);
  verConfirmar = signal(false);

  ngOnInit(): void {
    this.token = this.route.snapshot.queryParamMap.get('token')?.trim() ?? '';
    if (!this.token) {
      this.cargando.set(false);
      this.exito.set(false);
      this.mensaje.set('El enlace de activación no es válido o está incompleto.');
      return;
    }
    this.cargarIdentidad();
  }

  private cargarIdentidad(): void {
    const params = new HttpParams().set('token', this.token);
    this.http.get<InfoActivacion>(`${API_URL}/auth/activar/info`, { params }).subscribe({
      next: (data) => {
        this.datosUsuario.set({
          usuario: data.usuario,
          cargo: data.cargo || 'Sin cargo asignado'
        });
        this.cargando.set(false);
      },
      error: () => {
        this.cargando.set(false);
        this.exito.set(false);
        this.mensaje.set('El enlace no es válido, ya fue utilizado o venció.');
      }
    });
  }

  tieneMin(): boolean { return this.clave.length >= 8; }
  tieneMayus(): boolean { return /[A-Z]/.test(this.clave); }
  tieneMinus(): boolean { return /[a-z]/.test(this.clave); }
  tieneSimbolo(): boolean { return /[^A-Za-z0-9]/.test(this.clave); }
  claveValida(): boolean { return this.tieneMin() && this.tieneMayus() && this.tieneMinus() && this.tieneSimbolo(); }

  irAlLogin(): void {
    this.router.navigate(['/auth/login'], { queryParams: { activada: '1' } });
  }

  activar(): void {
    if (this.enviando()) return;

    if (!this.claveValida()) {
      this.mensaje.set('La clave no cumple lo requerido. Revísala.');
      this.exito.set(false);
      this.mostrarReglas.set(true);
      return;
    }

    if (this.clave !== this.confirmar) {
      this.mensaje.set('Las claves no coinciden.');
      this.exito.set(false);
      return;
    }

    this.enviando.set(true);
    this.mensaje.set('');

    this.http.post(`${API_URL}/auth/activar`, { token: this.token, clave: this.clave }, { responseType: 'text' })
      .subscribe({
        next: () => {
          this.enviando.set(false);
          this.exito.set(true);
          this.mensaje.set('Cuenta activada correctamente. Te llevamos a iniciar sesión.');
          setTimeout(() => this.irAlLogin(), 1200);
        },
        error: () => {
          this.enviando.set(false);
          this.exito.set(false);
          this.mensaje.set('El enlace no es válido o venció.');
        }
      });
  }
}