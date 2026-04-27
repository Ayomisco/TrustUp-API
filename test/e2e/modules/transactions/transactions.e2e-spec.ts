import { Test, TestingModule } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { UnauthorizedException, ValidationPipe, ServiceUnavailableException, BadRequestException } from '@nestjs/common';
import { FastifyAdapter, NestFastifyApplication } from '@nestjs/platform-fastify';
import { TransactionsController } from '../../../../src/modules/transactions/transactions.controller';
import { TransactionsService } from '../../../../src/modules/transactions/transactions.service';
import { JwtAuthGuard } from '../../../../src/common/guards/jwt-auth.guard';

describe('TransactionsController (e2e)', () => {
  let app: NestFastifyApplication;

  const validWallet = 'GABCDEFGHIJKLMNOPQRSTUVWXYZ234567ABCDEFGHIJKLMNOPQRSTUVW';

  const validXdr =
    'AAAAAgAAAABNkG1JWaU7AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=';

  const mockTransactionsService = {
    submitTransaction: jest.fn(),
  };

  const mockJwtAuthGuard = {
    canActivate: jest.fn((context) => {
      const req = context.switchToHttp().getRequest();
      const authHeader = req.headers['authorization'];

      if (!authHeader?.startsWith('Bearer ')) {
        throw new UnauthorizedException('No token provided');
      }

      req.user = { wallet: validWallet };
      return true;
    }),
  };

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [ConfigModule.forRoot({ isGlobal: true })],
      controllers: [TransactionsController],
      providers: [
        { provide: TransactionsService, useValue: mockTransactionsService },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue(mockJwtAuthGuard)
      .compile();

    app = moduleFixture.createNestApplication<NestFastifyApplication>(
      new FastifyAdapter(),
    );

    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    );

    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });

  afterAll(async () => {
    if (app) await app.close();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    mockJwtAuthGuard.canActivate.mockImplementation((context) => {
      const req = context.switchToHttp().getRequest();
      const authHeader = req.headers['authorization'];
      if (!authHeader?.startsWith('Bearer ')) {
        throw new UnauthorizedException('No token provided');
      }
      req.user = { wallet: validWallet };
      return true;
    });
  });

  // ─── POST /transactions/submit ────────────────────────────────────────────

  describe('POST /transactions/submit', () => {
    it('should submit a valid XDR and return a hash with pending status', async () => {
      const mockResult = {
        transactionHash: 'a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2c3d4e5f6a1b2',
        status: 'pending' as const,
      };
      mockTransactionsService.submitTransaction.mockResolvedValue(mockResult);

      const res = await app.inject({
        method: 'POST',
        url: '/transactions/submit',
        headers: {
          authorization: 'Bearer valid.jwt.token',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ xdr: validXdr, type: 'deposit' }),
      });

      expect(res.statusCode).toBe(200);

      const body = JSON.parse(res.payload);
      expect(body).toEqual({
        success: true,
        data: mockResult,
        message: 'Transaction submitted successfully',
      });

      expect(mockTransactionsService.submitTransaction).toHaveBeenCalledWith(
        validWallet,
        { xdr: validXdr, type: 'deposit' },
      );
    });

    it('should return 400 when xdr field is missing', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/transactions/submit',
        headers: {
          authorization: 'Bearer valid.jwt.token',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ type: 'deposit' }),
      });

      expect(res.statusCode).toBe(400);
      expect(mockTransactionsService.submitTransaction).not.toHaveBeenCalled();
    });

    it('should return 400 when xdr field is an empty string', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/transactions/submit',
        headers: {
          authorization: 'Bearer valid.jwt.token',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ xdr: '', type: 'deposit' }),
      });

      expect(res.statusCode).toBe(400);
      expect(mockTransactionsService.submitTransaction).not.toHaveBeenCalled();
    });

    it('should return 400 when type is an invalid enum value', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/transactions/submit',
        headers: {
          authorization: 'Bearer valid.jwt.token',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ xdr: validXdr, type: 'invalid_type' }),
      });

      expect(res.statusCode).toBe(400);
      expect(mockTransactionsService.submitTransaction).not.toHaveBeenCalled();
    });

    it('should return 400 when type field is missing', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/transactions/submit',
        headers: {
          authorization: 'Bearer valid.jwt.token',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ xdr: validXdr }),
      });

      expect(res.statusCode).toBe(400);
      expect(mockTransactionsService.submitTransaction).not.toHaveBeenCalled();
    });

    it('should return 401 when no bearer token is provided', async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/transactions/submit',
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify({ xdr: validXdr, type: 'deposit' }),
      });

      expect(res.statusCode).toBe(401);
      expect(mockTransactionsService.submitTransaction).not.toHaveBeenCalled();
    });

    it('should return 503 when the Stellar network is unavailable', async () => {
      mockTransactionsService.submitTransaction.mockRejectedValue(
        new ServiceUnavailableException({
          code: 'STELLAR_NETWORK_UNAVAILABLE',
          message: 'Stellar network is temporarily unavailable. Please try again later.',
        }),
      );

      const res = await app.inject({
        method: 'POST',
        url: '/transactions/submit',
        headers: {
          authorization: 'Bearer valid.jwt.token',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ xdr: validXdr, type: 'withdraw' }),
      });

      expect(res.statusCode).toBe(503);
    });

    it('should return 400 when Stellar rejects the XDR due to bad auth', async () => {
      mockTransactionsService.submitTransaction.mockRejectedValue(
        new BadRequestException({
          code: 'STELLAR_OP_BAD_AUTH',
          message: 'Invalid transaction signature. Please re-sign and try again.',
        }),
      );

      const res = await app.inject({
        method: 'POST',
        url: '/transactions/submit',
        headers: {
          authorization: 'Bearer valid.jwt.token',
          'content-type': 'application/json',
        },
        payload: JSON.stringify({ xdr: validXdr, type: 'loan_repay' }),
      });

      expect(res.statusCode).toBe(400);
    });

    it('should accept all valid transaction type enum values', async () => {
      const mockResult = {
        transactionHash: 'deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef',
        status: 'pending' as const,
      };
      mockTransactionsService.submitTransaction.mockResolvedValue(mockResult);

      const validTypes = ['loan_create', 'loan_repay', 'deposit', 'withdraw'];

      for (const type of validTypes) {
        const res = await app.inject({
          method: 'POST',
          url: '/transactions/submit',
          headers: {
            authorization: 'Bearer valid.jwt.token',
            'content-type': 'application/json',
          },
          payload: JSON.stringify({ xdr: validXdr, type }),
        });

        expect(res.statusCode).toBe(200);
      }

      expect(mockTransactionsService.submitTransaction).toHaveBeenCalledTimes(validTypes.length);
    });
  });
});
