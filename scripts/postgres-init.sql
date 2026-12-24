-- Executado pelo container do Postgres só na primeira vez que o volume é criado.
-- Banco separado para os testes, que o apagam e recriam a cada execução.
CREATE DATABASE pocket_plan_test;
