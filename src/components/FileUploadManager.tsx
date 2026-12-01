import React, { useState, useRef } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Upload, File, X, CheckCircle, AlertCircle, Download } from 'lucide-react';
import { parseFile, type ParsedMenuItem } from '../utils/fileParser';
import { getErrorMessage } from '../utils/errors';
import { formatMajorCurrency } from '../utils/currency';

interface FileUploadManagerProps {
    onImport: (items: ParsedMenuItem[]) => Promise<void>;
    disabled?: boolean;
    currency?: string;
}

const FileUploadManager: React.FC<FileUploadManagerProps> = ({
    onImport,
    disabled = false,
    currency = 'USD',
}) => {
    const [file, setFile] = useState<File | null>(null);
    const [dragActive, setDragActive] = useState(false);
    const dragCounter = useRef(0);
    const [parsing, setParsing] = useState(false);
    const [importing, setImporting] = useState(false);
    const [parsedItems, setParsedItems] = useState<ParsedMenuItem[]>([]);
    const [errors, setErrors] = useState<string[]>([]);
    const [success, setSuccess] = useState(false);
    const fileInputRef = useRef<HTMLInputElement>(null);

    const handleDrag = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        if (e.type === "dragenter" || e.type === "dragover") {
            dragCounter.current++;
            if (!dragActive) setDragActive(true);
        } else if (e.type === "dragleave") {
            dragCounter.current--;
            if (dragCounter.current <= 0) {
                dragCounter.current = 0;
                setDragActive(false);
            }
        }
    };

    const handleDrop = (e: React.DragEvent) => {
        e.preventDefault();
        e.stopPropagation();
        setDragActive(false);

        if (!disabled && e.dataTransfer.files && e.dataTransfer.files[0]) {
            handleFile(e.dataTransfer.files[0]);
        }
    };

    const handleChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        e.preventDefault();
        if (!disabled && e.target.files && e.target.files[0]) {
            handleFile(e.target.files[0]);
        }
    };

    const handleFile = async (selectedFile: File) => {
        setFile(selectedFile);
        setParsedItems([]);
        setErrors([]);
        setSuccess(false);
        setParsing(true);

        try {
            const result = await parseFile(selectedFile);
            setParsedItems(result.items);
            setErrors(result.errors);
        } catch (error: unknown) {
            setErrors([`Failed to parse file: ${getErrorMessage(error)}`]);
        } finally {
            setParsing(false);
        }
    };

    const handleImport = async () => {
        if (parsedItems.length === 0) return;

        setImporting(true);
        setErrors([]);

        try {
            await onImport(parsedItems);
            setSuccess(true);
            setTimeout(() => {
                resetUpload();
            }, 2000);
        } catch (error: unknown) {
            setErrors([`Import failed: ${getErrorMessage(error)}`]);
        } finally {
            setImporting(false);
        }
    };

    const resetUpload = () => {
        setFile(null);
        setParsedItems([]);
        setErrors([]);
        setSuccess(false);
        if (fileInputRef.current) {
            fileInputRef.current.value = '';
        }
    };

    const downloadTemplate = () => {
        const csvContent = 'Name,Price,Description,Category\nMargherita Pizza,12.99,Classic tomato and mozzarella,Pizza\nCaesar Salad,8.99,Fresh romaine with parmesan,Salad\nGarlic Bread,4.99,Toasted with garlic butter,Appetizer';
        const blob = new Blob([csvContent], { type: 'text/csv' });
        const url = window.URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = 'menu_template.csv';
        a.click();
        window.URL.revokeObjectURL(url);
    };

    return (
        <div className="space-y-6">
            {/* Upload Area */}
            <div
                className={`relative border-2 border-dashed rounded-2xl p-8 text-center transition-all duration-200 ${dragActive
                    ? 'border-orange-500 bg-orange-50'
                    : 'border-gray-300 hover:border-orange-400 hover:bg-gray-50'
                    }`}
                onDragEnter={handleDrag}
                onDragLeave={handleDrag}
                onDragOver={handleDrag}
                onDrop={handleDrop}
            >
                <input
                    ref={fileInputRef}
                    type="file"
                    accept=".csv,text/csv"
                    onChange={handleChange}
                    disabled={disabled}
                    className="hidden"
                    id="file-upload"
                />

                <motion.div
                    initial={{ scale: 1 }}
                    animate={{ scale: dragActive ? 1.1 : 1 }}
                    className="flex flex-col items-center gap-4"
                >
                    <div className="p-4 bg-orange-100 rounded-full">
                        <Upload className="h-8 w-8 text-orange-600" />
                    </div>

                    <div>
                        <p className="text-lg font-semibold text-gray-700 mb-1">
                            Drop your file here, or{' '}
                            <label htmlFor="file-upload" className="text-orange-600 hover:text-orange-700 cursor-pointer underline">
                                browse
                            </label>
                        </p>
                        <p className="text-sm text-gray-500">
                            Supports CSV files
                        </p>
                    </div>

                        <button
                            type="button"
                            onClick={downloadTemplate}
                            aria-label="Download a CSV menu template"
                        className="flex items-center gap-2 text-sm text-gray-600 hover:text-orange-600 transition-colors"
                        style={{ background: 'none', border: 'none', padding: '0.5rem', boxShadow: 'none' }}
                    >
                        <Download className="h-4 w-4" />
                        Download CSV Template
                    </button>
                </motion.div>
            </div>

            {/* File Info */}
            <AnimatePresence>
                {file && (
                    <motion.div
                        initial={{ opacity: 0, y: -10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -10 }}
                        className="flex items-center justify-between p-4 bg-gray-50 rounded-xl"
                    >
                        <div className="flex items-center gap-3">
                            <File className="h-5 w-5 text-gray-600" />
                            <div>
                                <p className="font-medium text-gray-900">{file.name}</p>
                                <p className="text-sm text-gray-500">
                                    {(file.size / 1024).toFixed(2)} KB
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={resetUpload}
                            aria-label="Remove selected file"
                            className="text-gray-400 hover:text-red-600 transition-colors"
                            style={{ background: 'none', border: 'none', padding: '0.5rem', boxShadow: 'none' }}
                        >
                            <X className="h-5 w-5" />
                        </button>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Parsing Status */}
            {parsing && (
                <div className="flex items-center justify-center gap-2 p-4 bg-blue-50 rounded-xl">
                    <div className="pulse">⏳</div>
                    <span className="text-blue-700 font-medium">Parsing file...</span>
                </div>
            )}

            {/* Errors */}
            <AnimatePresence>
                {errors.length > 0 && (
                    <motion.div
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        className="p-4 bg-red-50 border border-red-200 rounded-xl"
                    >
                        <div className="flex items-start gap-2">
                            <AlertCircle className="h-5 w-5 text-red-600 flex-shrink-0 mt-0.5" />
                            <div className="flex-1">
                                <p className="font-semibold text-red-900 mb-2">Parsing Errors:</p>
                                <ul className="list-disc list-inside space-y-1 text-sm text-red-700">
                                    {errors.map((error, index) => (
                                        <li key={index}>{error}</li>
                                    ))}
                                </ul>
                            </div>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Success Message */}
            <AnimatePresence>
                {success && (
                    <motion.div
                        initial={{ opacity: 0, scale: 0.95 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.95 }}
                        className="p-4 bg-green-50 border border-green-200 rounded-xl"
                    >
                        <div className="flex items-center gap-2">
                            <CheckCircle className="h-5 w-5 text-green-600" />
                            <span className="font-semibold text-green-900">
                                Successfully imported {parsedItems.length} items!
                            </span>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>

            {/* Preview */}
            <AnimatePresence>
                {parsedItems.length > 0 && !success && (
                    <motion.div
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: 10 }}
                        className="space-y-4"
                    >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                            <h3 className="text-lg font-semibold text-gray-900">
                                Preview ({parsedItems.length} items)
                            </h3>
                            <motion.button
                                onClick={handleImport}
                                disabled={importing || disabled}
                                whileHover={{ scale: importing ? 1 : 1.05 }}
                                whileTap={{ scale: importing ? 1 : 0.95 }}
                                className="w-full px-6 py-2.5 bg-orange-600 text-white rounded-xl font-semibold hover:bg-orange-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shadow-lg sm:w-auto"
                            >
                                {importing ? 'Importing...' : `Import ${parsedItems.length} Items`}
                            </motion.button>
                        </div>

                        <div className="max-h-96 max-w-full overflow-auto overscroll-contain border border-gray-200 rounded-xl">
                            <table className="w-full min-w-[40rem]">
                                <thead className="bg-gray-50 sticky top-0">
                                    <tr>
                                        <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase">Name</th>
                                        <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase">Price</th>
                                        <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase">Category</th>
                                        <th className="px-4 py-3 text-left text-xs font-semibold text-gray-700 uppercase">Description</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-200">
                                    {parsedItems.map((item, index) => (
                                        <tr key={index} className="hover:bg-gray-50 transition-colors">
                                            <td className="px-4 py-3 text-sm font-medium text-gray-900">{item.name}</td>
                                            <td className="px-4 py-3 text-sm text-gray-700">
                                                {formatMajorCurrency(item.price, currency)}
                                            </td>
                                            <td className="px-4 py-3 text-sm text-gray-600">{item.category || '-'}</td>
                                            <td className="px-4 py-3 text-sm text-gray-600">{item.description || '-'}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </motion.div>
                )}
            </AnimatePresence>
        </div>
    );
};

export default FileUploadManager;
