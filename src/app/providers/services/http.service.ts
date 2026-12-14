import {
    HttpClient,
    HttpErrorResponse,
    HttpHeaders,
    HttpParams
} from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { firstValueFrom, timer } from 'rxjs';
import { retry, timeout as rxTimeout } from 'rxjs/operators';
import { environment } from '../../../environments/environment';
import { JwtService } from '../storage/jwt.service';
import { ResponseModel } from '../../models/model';

export interface RequestOptions {
    headers?: HttpHeaders | { [header: string]: string | string[] };
    params?: HttpParams | { [param: string]: string | string[] };
    reportProgress?: boolean;
    withCredentials?: boolean;
    timeoutMs?: number;
    maxRetries?: number;
    baseUrl?: string; // Optional: override default baseUrl for this request
}

@Injectable({
    providedIn: 'root'
})
export class HttpService {
    private readonly DEFAULT_TIMEOUT = 30000;
    private readonly MAX_RETRIES = 1;
    private http = inject(HttpClient);
    private jwtService = inject(JwtService);
    private baseUrl = environment.appServerBaseUrl || '';

    constructor() { }

    /**
     * Login Request - Handles Authentication Storage
     */
    async login<T = any>(url: string, body: any, options?: RequestOptions): Promise<ResponseModel> {
        const response = await this.post<T>(url, body, options);
        if (response.isSuccess && response.responseBody) {
            this.jwtService.setLoginDetail(response.responseBody, response.accessToken);
        }
        return response;
    }

    /**
     * GET Request
     */
    async get<T = any>(url: string, options?: RequestOptions): Promise<ResponseModel> {
        return this.sendRequest<T>('GET', url, null, options);
    }

    /**
     * POST Request
     */
    async post<T = any>(url: string, body: any, options?: RequestOptions): Promise<ResponseModel> {
        return this.sendRequest<T>('POST', url, body, options);
    }

    /**
     * PUT Request
     */
    async put<T = any>(url: string, body: any, options?: RequestOptions): Promise<ResponseModel> {
        return this.sendRequest<T>('PUT', url, body, options);
    }

    /**
     * DELETE Request
     */
    async delete<T = any>(url: string, options?: RequestOptions): Promise<ResponseModel> {
        return this.sendRequest<T>('DELETE', url, null, options);
    }

    /**
     * PATCH Request
     */
    async patch<T = any>(url: string, body: any, options?: RequestOptions): Promise<ResponseModel> {
        return this.sendRequest<T>('PATCH', url, body, options);
    }

    /**
     * Core request handler - returns validated ResponseModel
     */
    private async sendRequest<T>(
        method: string,
        url: string,
        body?: any,
        options: RequestOptions = {}
    ): Promise<ResponseModel> {
        // Use custom baseUrl from options if provided, otherwise use default
        const effectiveBaseUrl = options.baseUrl ?? this.baseUrl;
        const fullUrl = url.startsWith('http') ? url : `${effectiveBaseUrl}${url.startsWith('/') ? '' : url}`;

        const timeoutMs = options.timeoutMs ?? this.DEFAULT_TIMEOUT;
        const isIdempotentMethod = method === 'GET' || method === 'HEAD' || method === 'OPTIONS';
        const maxRetries = options.maxRetries ?? (isIdempotentMethod ? this.MAX_RETRIES : 0);

        const httpOptions: any = {
            body,
            headers: options.headers,
            params: options.params,
            observe: 'body',
            responseType: 'json',
            withCredentials: options.withCredentials ?? true
        };

        try {
            const request$ = this.http.request<T>(method, fullUrl, httpOptions).pipe(
                rxTimeout(timeoutMs),
                retry({
                    count: maxRetries,
                    delay: (error, retryCount) => {
                        if (error.status >= 400 && error.status < 500) {
                            throw error;
                        }
                        const delayMs = 500 * Math.pow(2, retryCount);
                        return timer(delayMs);
                    }
                })
            );

            const response = await firstValueFrom(request$) as unknown as ResponseModel;
            if (response && typeof response === 'object') {
                response.isSuccess =
                    response.httpStatusCode == 200 ||
                    response.httpStatusCode == 201 ||
                    (response.httpStatusCode === undefined && response.isSuccess !== false);
            }
            return response;

        } catch (error) {
            return this.handleError(error);
        }
    }

    /**
     * Check if response body is empty
     */
    private isEmptyResponse(body: any): boolean {
        if (body === null || body === undefined) {
            return true;
        }

        if (typeof body === 'string' && body.trim() === '') {
            return true;
        }

        if (Array.isArray(body) && body.length === 0) {
            return true;
        }

        if (typeof body === 'object' && Object.keys(body).length === 0) {
            return true;
        }

        return false;
    }

    /**
     * Handle HTTP errors and return ResponseModel
     */
    private handleError(error: any): ResponseModel {
        if (error instanceof HttpErrorResponse) {
            const statusCode = error.status;
            const serverMsg = error.error?.httpStatusMessage || error.error?.message || error.error?.errorMessage;
            let message = serverMsg || error.message || 'An error occurred';
            let statusMessage = error.error?.httpStatusMessage || error.statusText || 'Error';

            // Handle common error scenarios
            if (statusCode === 0) {
                message = 'Unable to connect to server. Please check your network connection';
                statusMessage = 'Network Error';
            } else if (statusCode === 400) {
                message = serverMsg || 'Bad request. Please check your input';
                statusMessage = error.error?.httpStatusMessage || 'Bad Request';
            } else if (statusCode === 401) {
                message = serverMsg || 'Unauthorized. Please login again';
                statusMessage = error.error?.httpStatusMessage || 'Unauthorized';
            } else if (statusCode === 403) {
                message = serverMsg || 'Access denied. You do not have permission';
                statusMessage = error.error?.httpStatusMessage || 'Forbidden';
            } else if (statusCode === 404) {
                message = serverMsg || 'Resource not found';
                statusMessage = error.error?.httpStatusMessage || 'Not Found';
            } else if (statusCode === 408) {
                message = serverMsg || 'Request timeout. Please try again';
                statusMessage = error.error?.httpStatusMessage || 'Request Timeout';
            } else if (statusCode === 500) {
                message = serverMsg || 'Internal server error. Please try again later';
                statusMessage = error.error?.httpStatusMessage || 'Internal Server Error';
            } else if (statusCode === 502) {
                message = serverMsg || 'Bad gateway. Server is temporarily unavailable';
                statusMessage = error.error?.httpStatusMessage || 'Bad Gateway';
            } else if (statusCode === 503) {
                message = serverMsg || 'Service unavailable. Please try again later';
                statusMessage = error.error?.httpStatusMessage || 'Service Unavailable';
            } else if (statusCode === 504) {
                message = serverMsg || 'Gateway timeout. Please try again';
                statusMessage = error.error?.httpStatusMessage || 'Gateway Timeout';
            }

            return this.buildResponse(false, statusCode, statusMessage, error.error, message);
        }

        // Handle timeout error
        if (error?.name === 'TimeoutError') {
            return this.buildResponse(false, 408, 'Request Timeout', null, 'Request timed out. Please try again');
        }

        // Generic error
        return this.buildResponse(false, 0, 'Unknown Error', null, error?.message || 'An unexpected error occurred');
    }

    /**
     * Build ResponseModel object
     */
    private buildResponse(
        isSuccess: boolean,
        httpStatusCode: number,
        httpStatusMessage: string,
        responseBody: any,
        message: string
    ): ResponseModel {
        return {
            accessToken: '',
            httpStatusCode: httpStatusCode,
            httpStatusMessage: httpStatusMessage,
            responseBody: responseBody,
            errorCode: '',
            errorMessage: '',
            isSuccess: isSuccess,
            message: message
        };
    }
}
