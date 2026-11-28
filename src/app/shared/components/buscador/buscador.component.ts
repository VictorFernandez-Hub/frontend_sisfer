import { Component, output, input } from '@angular/core';

@Component({
  selector: 'app-buscador',
  standalone: true,
  imports: [],
  templateUrl: './buscador.component.html',
  styleUrls: ['./buscador.component.css']
})
export class BuscadorComponent {
  placeholder = input<string>('Buscar...');
  alBuscar = output<string>();

  onInput(event: Event): void {
    const elemento = event.target as HTMLInputElement;
    this.alBuscar.emit(elemento.value);
  }
}