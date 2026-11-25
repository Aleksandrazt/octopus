local stream, state, invalid = unpack(KEYS)
local group, message, consumer, operation, status, field, detail = unpack(ARGV)
local pending = redis.call('XPENDING', stream, group, message, message, 1)
if #pending == 0 or pending[1][2] ~= consumer then
    return 0
end
if operation == 'start' then
    local attempts = pending[1][4]
    redis.call('HSET', state, 'status', status, 'attempts', attempts)
    return attempts
elseif operation == 'finish' then
    redis.call('HSET', state, 'status', status, field, detail)
elseif operation == 'quarantine' then
    redis.call('XADD', invalid, '*', 'message', message, 'error', detail)
else
    return redis.error_reply('Неизвестная операция очереди')
end
redis.call('XACK', stream, group, message)
return 1
