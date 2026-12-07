/*
  Simulação de bloqueio para testar o monitor.
  Abra 3 janelas/conexões separadas (SSMS, Azure Data Studio, DBeaver...).
*/

------------------------------------------------------------
-- 0) PREPARAÇÃO (rodar uma vez, em qualquer janela)
------------------------------------------------------------
IF DB_ID('LockLab') IS NULL CREATE DATABASE LockLab;
GO
USE LockLab;
GO
IF OBJECT_ID('dbo.Pedidos') IS NULL
BEGIN
  CREATE TABLE dbo.Pedidos (
    id      int           NOT NULL CONSTRAINT PK_Pedidos PRIMARY KEY,
    cliente nvarchar(100) NOT NULL,
    status  int           NOT NULL
  );
  INSERT dbo.Pedidos (id, cliente, status) VALUES (1, N'Ana', 1), (2, N'Bruno', 1), (3, N'Carla', 1);
END
GO

------------------------------------------------------------
-- 1) JANELA A: o CAUSADOR. Abre a transação e NÃO finaliza.
------------------------------------------------------------
USE LockLab;
BEGIN TRAN;
UPDATE dbo.Pedidos SET status = 2 WHERE id = 1;
-- não rode COMMIT/ROLLBACK ainda: a sessão fica "sleeping" segurando lock X

------------------------------------------------------------
-- 2) JANELA B: VÍTIMA. Fica travada esperando a janela A.
------------------------------------------------------------
USE LockLab;
UPDATE dbo.Pedidos SET status = 3 WHERE id = 1;

------------------------------------------------------------
-- 3) JANELA C (opcional): outra vítima, agora de leitura.
--    Obs.: se o banco usa READ_COMMITTED_SNAPSHOT (padrão no Azure SQL),
--    SELECT não bloqueia; use um UPDATE como na janela B.
------------------------------------------------------------
USE LockLab;
SELECT * FROM dbo.Pedidos WHERE id = 1;

------------------------------------------------------------
-- 4) Para liberar: volte na JANELA A e rode
------------------------------------------------------------
ROLLBACK;   -- ou COMMIT;
