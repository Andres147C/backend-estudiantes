import {
  Entity,
  PrimaryGeneratedColumn,
  Column,
  ManyToOne,
  JoinColumn,
} from 'typeorm';
import { Rol } from '../../roles/entities/rol.entity';
import { Carrera } from '../../carreras/entities/carrera.entity';

// Misma tabla `usuarios` de guanabana3 que usa backend-login.
// Aqui se le llama "estudiante" a nivel de negocio, pero es el mismo
// registro de usuario del sistema (puede iniciar sesion con esas
// credenciales una vez creado).
@Entity('usuarios')
export class Usuario {
  @PrimaryGeneratedColumn()
  id: number;

  @ManyToOne(() => Rol, { eager: true })
  @JoinColumn({ name: 'rol_id' })
  rol: Rol;

  // Solo estudiantes (AGROPECUARIA | ALIMENTOS); null para admin/docente.
  @ManyToOne(() => Carrera, { eager: true, nullable: true })
  @JoinColumn({ name: 'carrera_id' })
  carrera: Carrera | null;

  // Quién registró al usuario (admin o docente).
  @Column({ name: 'creado_por', type: 'int', nullable: true })
  creadoPor: number | null;

  @Column({ unique: true, length: 10, nullable: true })
  cedula: string;

  @Column({ length: 100, nullable: false })
  nombres: string;

  @Column({ length: 100, nullable: false })
  apellidos: string;

  @Column({ length: 20, nullable: true })
  telefono: string;

  @Column({ unique: true, length: 150, nullable: false })
  correo: string;

  @Column({ length: 255, nullable: false })
  password_hash: string;

  @Column({ default: true })
  activo: boolean;

  @Column({ default: 0 })
  intentos_fallidos: number;

  @Column({ name: 'debe_cambiar_clave', default: false })
  debeCambiarClave: boolean;

  // Lo marca backend-login cuando el usuario prueba que el correo es suyo
  // (código del primer ingreso o recuperación). NULL = sin verificar.
  @Column({ name: 'correo_verificado_at', type: 'timestamptz', nullable: true })
  correoVerificadoAt: Date | null;
}
