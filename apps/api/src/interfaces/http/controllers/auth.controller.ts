import { Body, Controller, Get, Inject, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
  CompleteNewPasswordInput,
  completeNewPasswordSchema,
  LoginInput,
  loginSchema,
} from '@criceco/shared';
import { AuthenticatedPrincipal, AuthProviderPort } from '../../../application/ports/auth.port';
import { PORT_TOKENS } from '../../../application/ports/tokens';
import { AuthGuard } from '../auth/auth.guard';
import { CurrentUser } from '../auth/decorators';
import { ZodValidationPipe } from '../pipes/zod-validation.pipe';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {
  constructor(
    @Inject(PORT_TOKENS.AUTH_PROVIDER)
    private readonly authProvider: AuthProviderPort,
  ) {}

  @Post('login')
  @ApiOperation({ summary: 'Sign in with Cognito email & password (Admin or Ground Owner)' })
  async login(@Body(new ZodValidationPipe(loginSchema)) body: LoginInput) {
    return this.authProvider.login(body.email, body.password);
  }

  @Post('complete-new-password')
  @ApiOperation({ summary: 'Complete first-time permanent password setup after admin provisioning' })
  async completeNewPassword(
    @Body(new ZodValidationPipe(completeNewPasswordSchema)) body: CompleteNewPasswordInput,
  ) {
    return this.authProvider.completeNewPassword(body.email, body.session, body.newPassword);
  }

  @Get('me')
  @UseGuards(AuthGuard)
  @ApiBearerAuth()
  @ApiOperation({ summary: 'Return authenticated principal from verified JWT' })
  me(@CurrentUser() user: AuthenticatedPrincipal) {
    return { principal: user };
  }
}
