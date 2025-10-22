## OrderCreated v1
Producer: repo-a
Consumers: repo-b, repo-c
Schema: schemas/dto/order.yaml
Channel: orders.stream
Semantics:
- At-least-once delivery
- Идемпотентность на стороне потребителей


