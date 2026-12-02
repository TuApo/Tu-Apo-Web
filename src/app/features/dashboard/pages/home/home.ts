import {  Component , ChangeDetectionStrategy } from '@angular/core';
import { CarruselHomeComponent } from '../../../../shared/components/carrusel/carrusel-home.component';

@Component({
  changeDetection: ChangeDetectionStrategy.OnPush,
  selector: 'app-home',
  imports: [CarruselHomeComponent],
  templateUrl: './home.html',
  styleUrl: './home.css'
} )
export class Home {

}
