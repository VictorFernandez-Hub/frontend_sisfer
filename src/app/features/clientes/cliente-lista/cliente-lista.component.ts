import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { Cliente } from '../modelos/cliente.model';
import { BuscadorComponent } from '../../../shared/components/buscador/buscador.component';
import { extraerMensajeError } from '../../../shared/utils/http-error.util';
import { ClienteService } from '../servicios/cliente.service';
import { AuthService } from '@core/services/auth.service';
import { ClienteFormComponent } from '../cliente-form/cliente-form.component';
import { NotificationService } from '../../../core/services/notification.service';
import { enmascararNombre } from '../../../shared/utils/privacidad.util';

@Component({
  selector: 'app-cliente-list',
  standalone: true,
  imports: [CommonModule, BuscadorComponent, ClienteFormComponent],
  templateUrl: './cliente-lista.component.html',
  styleUrl: './cliente-lista.component.css'
})
export class ClienteListaComponent implements OnInit {
  private clienteService = inject(ClienteService);
  private auth = inject(AuthService);
  private notificationService = inject(NotificationService);

  nombreVisible(cliente: Cliente): string {
    return cliente.tipo_doc === 'DNI' ? enmascararNombre(cliente.nombres) : cliente.nombres;
  }

  puedeModificar(): boolean {
    return this.auth.tieneRol([
      'ADMIN_SISTEMA', 'ROLE_ADMIN_SISTEMA',
      'ADMIN_NEGOCIO', 'ROLE_ADMIN_NEGOCIO',
      'VENDEDOR', 'ROLE_VENDEDOR',
      'MOD_CLIENTES'
    ]);
  }

  clientes = signal<Cliente[]>([]);
  private clientesOriginales: Cliente[] = [];
  clienteParaEditar = signal<Cliente | null>(null);
  cargando = signal<boolean>(false);
  errorMessage = signal<string>('');

  ngOnInit(): void {
    this.cargarClientes();
  }

  filtrarClientes(termino: string): void {
    const filtro = termino.trim().toLowerCase();
    if (!filtro) {
      this.clientes.set(this.clientesOriginales);
      return;
    }

    const resultados = this.clientesOriginales.filter(cliente => {
      const nombres = cliente.nombres?.toLowerCase() || '';
      const numDoc = cliente.num_doc?.toLowerCase() || '';
      const email = cliente.email?.toLowerCase() || '';
      const telefono = cliente.telefono?.toLowerCase() || '';

      return nombres.includes(filtro) || numDoc.includes(filtro) || email.includes(filtro) || telefono.includes(filtro);
    });

    this.clientes.set(resultados);
  }

  cargarClientes(): void {
    this.cargando.set(true);
    this.errorMessage.set('');

    this.clienteService.obtenerClientes().subscribe({
      next: (data) => {
        this.clientesOriginales = data;
        this.clientes.set(data);
        this.cargando.set(false);
      },
      error: (err: HttpErrorResponse) => {
        console.error('Error al obtener los clientes desde MySQL:', err);
        const msg = extraerMensajeError(err, 'No se pudieron obtener los datos. Verifique si inició sesión.');
        this.errorMessage.set(msg);
        this.notificationService.mostrar(msg, 'error');
        this.cargando.set(false);
      }
    });
  }

  prepararNuevoCliente(): void {
    this.errorMessage.set('');
    this.clienteParaEditar.set(null);
  }

  editar(cliente: Cliente): void {
    this.errorMessage.set('');
    this.clienteParaEditar.set(cliente);
  }

  guardarCliente(valoresForm: Cliente): void {
    this.errorMessage.set('');

    if (this.clienteParaEditar()) {
      const id = this.clienteParaEditar()!.id_cliente!;
      const clienteActualizar: Cliente = {
        ...this.clienteParaEditar()!,
        ...valoresForm
      };

      this.clienteService.actualizarCliente(id, clienteActualizar).subscribe({
        next: () => {
          this.cargarClientes();
          this.cerrarModal();
          this.notificationService.mostrar('Cliente actualizado exitosamente.', 'success');
        },
        error: (err: HttpErrorResponse) => {
          console.error('Error al actualizar el cliente:', err);
          const msg = extraerMensajeError(err, 'No se pudo actualizar el cliente.');
          this.errorMessage.set(msg);
          this.notificationService.mostrar(msg, 'error');
        }
      });
    } else {
      const nuevoCliente: Cliente = {
        ...valoresForm
      };

      this.clienteService.crearCliente(nuevoCliente).subscribe({
        next: () => {
          this.cargarClientes();
          this.cerrarModal();
          this.notificationService.mostrar('Cliente registrado correctamente.', 'success');
        },
        error: (err: HttpErrorResponse) => {
          console.error('Error al crear el cliente:', err);
          const msg = extraerMensajeError(err, 'No se pudo registrar el cliente.');
          this.errorMessage.set(msg);
          this.notificationService.mostrar(msg, 'error');
        }
      });
    }
  }

  eliminar(id_cliente: number | undefined): void {
    if (!id_cliente) return;

    if (confirm('¿Está seguro de eliminar este cliente?')) {
      this.clienteService.eliminarCliente(id_cliente).subscribe({
        next: () => {
          this.cargarClientes();
          this.notificationService.mostrar('Cliente eliminado correctamente.', 'delete');
        },
        error: (err: HttpErrorResponse) => {
          console.error('Error al eliminar el cliente:', err);
          const msg = extraerMensajeError(err, 'No se pudo eliminar el cliente.');
          this.errorMessage.set(msg);
          this.notificationService.mostrar(msg, 'error');
        }
      });
    }
  }

  private cerrarModal(): void {
    const modalElement = document.getElementById('modalRegistroCli');
    if (modalElement) {
      const modalInstance = (window as any).bootstrap?.Modal?.getInstance(modalElement);
      modalInstance?.hide();
    }
  }
}