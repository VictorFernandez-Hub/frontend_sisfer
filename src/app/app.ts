import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { GlobalModalComponent } from './shared/components/global-modal/global-modal.component';
import { AuthService } from './core/services/auth.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, GlobalModalComponent],
  templateUrl: './app.html',
  styleUrl: './app.css'
})
export class App {
  protected readonly authService = inject(AuthService);
}